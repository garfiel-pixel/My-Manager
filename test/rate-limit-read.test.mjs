/* ============================================================
   READ-BUCKET RATE LIMITS (owner report 2026-12-26)
   ------------------------------------------------------------
   Leaving a project and opening another inside the same minute used to
   answer 429: a launcher boot plus one project open burned ~26 of the shared
   `general` 30/min allowance, and the click's POST /load was the request
   that tripped it.

   What must stay true:
     - read-only cloud routes get their own 60/min `cloudRead` bucket;
     - a signed-in session request is keyed on the verified account, not the
       IP, so one account's burst never touches another behind the same NAT;
     - an anonymous / invalid-cookie request still falls back to the IP key;
     - code-bearing traffic keeps its own per-code bucket;
     - `general` writes still cap at 30/min and are independent of reads;
     - `presence` has its own 30/min bucket;
     - the 429 response carries Retry-After;
     - the router wires the read routes to `cloudRead`.
   ============================================================ */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  SESSION_COOKIE,
  bytesToBase64Url,
  cloudRateCheck,
  cloudRateLimited,
  sessionKey,
  __resetRateStateForTest
} from '../src/lib/http.js';

const SECRET = 'test-session-secret';
const ENV = { GOOGLE_CLIENT_SECRET: SECRET };

async function mint(sub) {
  const key = await sessionKey(ENV);
  const payload = { sub, exp: Math.floor(Date.now() / 1000) + 3600 };
  const body = new TextEncoder().encode(JSON.stringify(payload));
  const sig = await crypto.subtle.sign('HMAC', key, body);
  return bytesToBase64Url(body) + '.' + bytesToBase64Url(new Uint8Array(sig));
}

function req(opts) {
  const o = opts || {};
  const headers = { 'CF-Connecting-IP': o.ip || '198.51.100.1' };
  if (o.token) {
    headers.Cookie = SESSION_COOKIE + '=' + o.token;
  }
  if (o.code) {
    headers['X-Owner-Code'] = o.code;
  }
  return new Request('https://app.test/api/cloud/projects', { method: 'GET', headers });
}

async function burst(token, bucket, n, opts) {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(
      await cloudRateCheck(req({ token, ip: (opts && opts.ip) || '198.51.100.1' }), bucket, ENV)
    );
  }
  return out;
}

test('cloudRead: a session account gets 60 reads a minute, the 61st is limited', async () => {
  __resetRateStateForTest();
  const token = await mint('acct-a');
  const r = await burst(token, 'cloudRead', 61);
  assert.equal(
    r.slice(0, 60).every(x => x.limited === false),
    true,
    'first 60 reads must pass'
  );
  assert.equal(r[60].limited, true, '61st read must be limited');
  assert.ok(r[60].retryAfter > 0 && r[60].retryAfter <= 60, 'retryAfter in 1..60');
});

test('cloudRead: a second account on the same IP is unaffected by the first burst', async () => {
  __resetRateStateForTest();
  const a = await mint('acct-a');
  const b = await mint('acct-b');
  const ra = await burst(a, 'cloudRead', 61);
  assert.equal(ra[60].limited, true);
  const rb = await cloudRateCheck(req({ token: b }), 'cloudRead', ENV);
  assert.equal(rb.limited, false, 'account B must not inherit account A bucket');
});

test('cloudRead: the account key is shared across IPs, not per-IP', async () => {
  __resetRateStateForTest();
  const token = await mint('acct-roam');
  const first = await burst(token, 'cloudRead', 30, { ip: '198.51.100.10' });
  const second = await burst(token, 'cloudRead', 31, { ip: '198.51.100.20' });
  assert.equal(
    first.every(x => x.limited === false) && second.slice(0, 30).every(x => x.limited === false),
    true
  );
  assert.equal(second[30].limited, true, '61st read from a second IP is still limited');
});

test('cloudRead: an invalid session cookie falls back to the IP key', async () => {
  __resetRateStateForTest();
  const out = [];
  for (let i = 0; i < 61; i++) {
    out.push(
      await cloudRateCheck(req({ token: 'not-a-session', ip: '203.0.113.9' }), 'cloudRead', ENV)
    );
  }
  assert.equal(
    out.slice(0, 60).every(x => x.limited === false),
    true
  );
  assert.equal(out[60].limited, true);
  // A valid session from the same IP still has its own account bucket.
  const ok = await cloudRateCheck(
    req({ token: await mint('acct-fresh'), ip: '203.0.113.9' }),
    'cloudRead',
    ENV
  );
  assert.equal(ok.limited, false);
});

test('cloudRead: a code-bearing request keeps its own per-code bucket', async () => {
  __resetRateStateForTest();
  const token = await mint('acct-a');
  const r = await burst(token, 'cloudRead', 61);
  assert.equal(r[60].limited, true);
  const coded = await cloudRateCheck(
    req({ token, code: 'ABCD-EFGH-JKLM-NPQR', ip: '198.51.100.1' }),
    'cloudRead',
    ENV
  );
  assert.equal(coded.limited, false, 'per-code bucket is separate from the account bucket');
});

test('general: writes still cap at 30/min for a signed-in account', async () => {
  __resetRateStateForTest();
  const token = await mint('acct-a');
  const r = await burst(token, 'general', 31);
  assert.equal(
    r.slice(0, 30).every(x => x.limited === false),
    true
  );
  assert.equal(r[30].limited, true);
});

test('general and cloudRead are independent buckets', async () => {
  __resetRateStateForTest();
  const token = await mint('acct-a');
  const g = await burst(token, 'general', 30);
  assert.equal(
    g.every(x => x.limited === false),
    true
  );
  const read = await cloudRateCheck(req({ token }), 'cloudRead', ENV);
  assert.equal(read.limited, false, 'an exhausted write bucket must not block reads');
  const read2 = await cloudRateCheck(req({ token }), 'general', ENV);
  assert.equal(read2.limited, true, 'the next write is still limited');
});

test('presence: own 30/min bucket, keyed by account', async () => {
  __resetRateStateForTest();
  const a = await mint('acct-presence-a');
  const r = await burst(a, 'presence', 31);
  assert.equal(
    r.slice(0, 30).every(x => x.limited === false),
    true
  );
  assert.equal(r[30].limited, true);
  const b = await cloudRateCheck(req({ token: await mint('acct-presence-b') }), 'presence', ENV);
  assert.equal(b.limited, false);
  const read = await cloudRateCheck(req({ token: a }), 'cloudRead', ENV);
  assert.equal(read.limited, false, 'presence burst must not spend the read allowance');
});

test('the 429 response carries a Retry-After header', () => {
  const res = cloudRateLimited(17);
  assert.equal(res.status, 429);
  assert.equal(res.headers.get('Retry-After'), '17');
});

test('router wires the read routes to cloudRead and presence', () => {
  const src = fs.readFileSync(new URL('../src/router.js', import.meta.url), 'utf8');
  assert.ok(
    src.includes("request.method === 'GET' ? 'cloudRead' : 'general'"),
    'GET-only routes use cloudRead'
  );
  assert.ok(
    src.includes(
      "op === 'recover' ? 'recover' : op === 'meta' || op === 'load' ? 'cloudRead' : 'general'"
    ),
    '/meta and /load use cloudRead'
  );
  assert.ok(src.includes("cloudRateCheck(request, 'presence', env)"), 'presence auth bucket');
  const reviews = src.slice(src.indexOf('reviewListMatch && request.method'));
  assert.ok(
    reviews.slice(0, 300).includes("rl(request, 'cloudRead', env)"),
    'review queue GET uses cloudRead'
  );
});
