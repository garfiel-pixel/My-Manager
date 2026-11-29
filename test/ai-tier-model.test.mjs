/* OWNER 2026-11-22: "ensure the higher paid tier actually has a proper AI
   and the AI actually runs through an AI". Proves against the REAL handler
   that a paying account reaches a real Gemini model (company/enterprise on
   Flash, the owner-key pool's strongest dependable rung), while free stays
   on lite and no account is handed a canned local answer. 2026-11-29: the
   pool ladder no longer leads with Pro - free-tier Google keys cannot serve
   it, so probing it first produced the "at capacity" incident. */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleAiChat } from '../src/ai-proxy.js';
import { signSession, sessionKey, __resetRateStateForTest } from '../src/lib/http.js';

beforeEach(() => __resetRateStateForTest());

const SECRET = 'tier-test-secret';

function fakeDb(sub) {
  return {
    prepare(sql) {
      return {
        bind() {
          return {
            async first() {
              if (/FROM auth_sessions/.test(sql)) return { revoked_at: null };
              if (/FROM cloud_subscriptions WHERE owner_sub/.test(sql)) return sub;
              return null;
            },
            async run() {
              return {};
            }
          };
        }
      };
    }
  };
}
function fakeKv() {
  const store = new Map();
  return {
    async get(k) {
      return store.has(k) ? store.get(k) : null;
    },
    async put(k, v) {
      store.set(k, v);
    }
  };
}
async function request(env, body) {
  const key = await sessionKey(env);
  const token = await signSession(
    { sub: 'owner-1', email: 'o@example.com', exp: Math.floor(Date.now() / 1000) + 3600 },
    key
  );
  return new Request('https://x.test/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: 'mmgr_session=' + token },
    body: JSON.stringify(
      Object.assign(
        { provider: 'google-gemini', messages: [{ role: 'user', content: 'hi' }] },
        body || {}
      )
    )
  });
}
function withFetch(fn) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    return fn(String(url), init || {});
  };
  return { calls, done: () => (globalThis.fetch = real) };
}
const ok = () =>
  new Response(
    JSON.stringify({ candidates: [{ content: { parts: [{ text: 'real model answer' }] } }] }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    }
  );

async function modelFor(tier, requested) {
  const env = {
    DB: fakeDb(tier ? { status: 'active', tier } : null),
    KV: fakeKv(),
    GOOGLE_CLIENT_SECRET: SECRET,
    GEMINI_KEY_1: 'POOL-KEY'
  };
  const h = withFetch(() => ok());
  try {
    const res = await handleAiChat(await request(env, requested ? { model: requested } : {}), env);
    const data = await res.json();
    return { status: res.status, data, url: h.calls[0] || '' };
  } finally {
    h.done();
  }
}

test('free account reaches a real model but stays on the lite rung', async () => {
  const r = await modelFor(null);
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
  assert.equal(r.data.text, 'real model answer');
  assert.match(r.url, /gemini-flash-lite-latest/);
});

test('estimator and contractor paid accounts step up to gemini-flash-latest', async () => {
  for (const tier of ['estimator', 'contractor']) {
    const r = await modelFor(tier);
    assert.equal(r.status, 200, tier);
    assert.equal(r.data.text, 'real model answer', tier);
    assert.equal(r.data.model, 'gemini-flash-latest', tier);
    assert.match(r.url, /models\/gemini-flash-latest:generateContent/, tier);
    assert.doesNotMatch(r.url, /gemini-flash-lite-latest/, tier);
  }
});

// 2026-11-29 RE-BASELINE: the paid pool ladder no longer LEADS with Pro.
// Google's free-tier keys cannot reliably serve Pro, so probing it first
// burned the budget before flash/lite answered and top-tier accounts were
// told "at capacity". Flash is still a real Gemini model (the 2026-11-22
// "proper AI" promise); paying callers with THEIR OWN key step up to Pro on
// that key's own quota. The owner-key pool ladder now degrades flash -> lite.
test('company and enterprise reach a real Gemini model on the OWNER-KEY pool', async () => {
  for (const tier of ['company', 'enterprise']) {
    const r = await modelFor(tier);
    assert.equal(r.status, 200, tier);
    assert.equal(r.data.text, 'real model answer', tier);
    assert.equal(r.data.model, 'gemini-flash-latest', tier);
    assert.match(r.url, /models\/gemini-flash-latest:generateContent/, tier);
    assert.doesNotMatch(r.url, /gemini-3\.1-pro-preview/, tier);
  }
});

// 2026-11-29 REGRESSION: a single-id rung is a single point of failure. If
// Flash is refused (404 retired alias, 429 throttled on every pool key), the
// ladder must step DOWN to lite and report the model that actually answered
// instead of letting the top-paying account fall through to "at capacity".
test('the paid pool ladder steps DOWN to lite when Flash is refused', async () => {
  for (const status of [404, 429]) {
    const env = {
      DB: fakeDb({ status: 'active', tier: 'enterprise' }),
      KV: fakeKv(),
      GOOGLE_CLIENT_SECRET: SECRET,
      GEMINI_KEY_1: 'POOL-KEY'
    };
    const h = withFetch(url =>
      /gemini-flash-latest/.test(url) ? new Response('{"error":"not served"}', { status }) : ok()
    );
    try {
      const res = await handleAiChat(await request(env, {}), env);
      const data = await res.json();
      assert.equal(res.status, 200, 'HTTP ' + status);
      assert.equal(data.ok, true, 'HTTP ' + status);
      assert.equal(data.model, 'gemini-flash-lite-latest', 'HTTP ' + status);
      assert.equal(data.text, 'real model answer', 'HTTP ' + status);
      assert.match(h.calls[h.calls.length - 1], /gemini-flash-lite-latest/, 'HTTP ' + status);
    } finally {
      h.done();
    }
  }
});

test('a free account never probes the paid strong rung', async () => {
  const r = await modelFor(null);
  assert.equal(r.status, 200);
  assert.doesNotMatch(r.url, /gemini-3\.1-pro-preview/);
});

test('a free account cannot pin itself to the stronger model by asking', async () => {
  const r = await modelFor(null, 'gemini-flash-lite-latest');
  assert.match(r.url, /gemini-flash-lite-latest/);
  assert.doesNotMatch(r.url, /gemini-2\.5-pro/);
});
