/* ============================================================
   KV OPERATION COALESCING (linked-sync release)
   ------------------------------------------------------------
   Local, deterministic proof of the two hot-path KV write removals:
     - a live session no longer writes KV 'valid' on every request
       (revocation markers still write, and are still read immediately);
     - idempotency uses D1 only, so an idempotent MCP retry performs
       zero KV operations instead of a KV get + KV put per write.
   ============================================================ */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SESSION_COOKIE, bytesToBase64Url, readSession, sessionKey } from '../src/lib/http.js';
import { withIdempotency } from '../src/lib/observe.js';

const SIGNING = crypto.randomUUID();

async function mint(payload) {
  const key = await sessionKey({ GOOGLE_CLIENT_SECRET: SIGNING });
  const body = new TextEncoder().encode(JSON.stringify(payload));
  const sig = await crypto.subtle.sign('HMAC', key, body);
  return bytesToBase64Url(body) + '.' + bytesToBase64Url(new Uint8Array(sig));
}

function countingEnv() {
  const ops = { kvGet: 0, kvPut: 0, dbFirst: 0, dbRun: 0 };
  const env = {
    GOOGLE_CLIENT_SECRET: SIGNING,
    KV: {
      async get() {
        ops.kvGet++;
        return null;
      },
      async put() {
        ops.kvPut++;
      }
    },
    DB: {
      prepare(sql) {
        return {
          bind() {
            return {
              async first() {
                ops.dbFirst++;
                if (sql.indexOf('auth_sessions') > -1) {
                  return { revoked_at: null };
                }
                return null;
              },
              async run() {
                ops.dbRun++;
                return { meta: { changes: 1 } };
              }
            };
          }
        };
      }
    }
  };
  return { env, ops };
}

test('ten authenticated requests on a live session perform zero KV writes', async () => {
  const token = await mint({
    sub: 'google-1',
    exp: Math.floor(Date.now() / 1000) + 3600,
    jti: 'jti-live'
  });
  const { env, ops } = countingEnv();
  for (let i = 0; i < 10; i++) {
    const req = new Request('http://127.0.0.1/api/cloud/projects', {
      headers: { Cookie: SESSION_COOKIE + '=' + token }
    });
    const s = await readSession(req, env);
    assert.equal(s && s.sub, 'google-1');
  }
  assert.equal(ops.kvPut, 0, 'no KV valid writes');
  assert.equal(ops.kvGet, 10, 'one revocation check per request, unchanged');
});

test('withIdempotency stores and replays through D1 with zero KV operations', async () => {
  const rows = new Map();
  const ops = { kvGet: 0, kvPut: 0 };
  const env = {
    KV: {
      async get() {
        ops.kvGet++;
        return null;
      },
      async put() {
        ops.kvPut++;
      }
    },
    DB: {
      prepare(sql) {
        return {
          bind(cacheKey, body, status) {
            return {
              async first() {
                const row = rows.get(cacheKey);
                return row || null;
              },
              async run() {
                rows.set(cacheKey, {
                  response_body: body,
                  response_status: status
                });
                return { meta: { changes: 1 } };
              }
            };
          }
        };
      }
    }
  };
  let runs = 0;
  const handler = async () => {
    runs++;
    return new Response(JSON.stringify({ ok: true, n: runs }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  };
  const req = () =>
    new Request('http://127.0.0.1/api/mcp', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'idem-key-1' }
    });
  const first = await withIdempotency(req(), env, handler);
  assert.equal(first.status, 200);
  assert.equal(runs, 1);
  const second = await withIdempotency(req(), env, handler);
  assert.equal(second.status, 200);
  assert.equal(second.headers.get('X-Idempotent'), 'true');
  assert.equal(runs, 1, 'replay must not run the handler again');
  assert.equal(ops.kvGet, 0);
  assert.equal(ops.kvPut, 0);
  assert.equal(rows.size, 1);
});
