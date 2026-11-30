/* ============================================================
   CLIENT-ERROR LOGBOOK (owner 2026-11-30)
   ------------------------------------------------------------
   Drives the real /api/errors handlers against an in-memory SQLite copy of
   migrations/0043_client_errors.sql:
     - ingest redacts credentials and dedupes by fingerprint;
     - the owner gate returns 404 to a stranger and to a signed-in non-owner;
     - manual close/reopen and device-scoped auto-close both work;
     - a recurrence reopens a closed row;
     - the retention sweep deletes an old closed row;
     - the dedicated resolve route cannot be turned into a logbook write.
   ============================================================ */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  handleErrorReport,
  handleErrorsList,
  handleErrorsClose,
  pruneErrors,
  isOwnerSession
} from '../src/errors.js';
import { routeApi } from '../src/router.js';
import { signSession, sessionKey } from '../src/lib/http.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = ['0043_client_errors.sql', '0044_client_error_kinds.sql'].map(f =>
  fs.readFileSync(path.join(ROOT, 'migrations', f), 'utf8')
);
const OWNER_EMAIL = 'garfieldprocis@gmail.com';
const SECRET = 'test-secret-client-errors';

function makeDb() {
  const db = new DatabaseSync(':memory:');
  MIGRATIONS.forEach(sql => db.exec(sql));
  function prepare(sql) {
    const stmt = {
      _args: [],
      bind(...args) {
        stmt._args = args;
        return stmt;
      },
      async run() {
        const info = db.prepare(sql).run(...stmt._args);
        return { meta: { changes: Number(info.changes) }, success: true };
      },
      async first() {
        const row = db.prepare(sql).get(...stmt._args);
        return row === undefined ? null : row;
      },
      async all() {
        return { results: db.prepare(sql).all(...stmt._args) };
      }
    };
    return stmt;
  }
  return { prepare, _raw: db };
}

function makeEnv() {
  return { SESSION_SECRET: SECRET, DB: makeDb() };
}

async function cookieFor(env, sub, email) {
  const key = await sessionKey(env);
  const token = await signSession({ sub, email, exp: Math.floor(Date.now() / 1000) + 3600 }, key);
  return 'mmgr_session=' + token;
}

function postRequest(body, cookie) {
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) {
    headers.Cookie = cookie;
  }
  return new Request('https://mymanagerworkspace.com/api/errors/report', {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
}

function getRequest(url, cookie) {
  const headers = {};
  if (cookie) {
    headers.Cookie = cookie;
  }
  return new Request('https://mymanagerworkspace.com' + url, { method: 'GET', headers });
}

function rows(env) {
  return env.DB._raw.prepare('SELECT * FROM client_errors ORDER BY last_seen DESC').all();
}

test('ingest redacts credentials and dedupes by fingerprint', async () => {
  const env = makeEnv();
  const first = await handleErrorReport(
    postRequest({
      page: '/project.html?code=secret',
      action: 'save',
      msg: 'failed with Bearer abcdefghijklmnop and mmgr_session=deadbeef',
      device: 'dev-1'
    }),
    env
  );
  assert.equal(first.status, 200);
  const after = rows(env);
  assert.equal(after.length, 1);
  assert.equal(after[0].page, '/project.html', 'query string is stripped');
  assert.equal(after[0].occurrences, 1);
  assert.ok(after[0].msg.indexOf('abcdefghijklmnop') === -1, 'bearer token removed');
  assert.ok(after[0].msg.indexOf('deadbeef') === -1, 'cookie value removed');

  const again = await handleErrorReport(
    postRequest({
      page: '/project.html?code=secret',
      action: 'save',
      msg: 'failed with Bearer abcdefghijklmnop and mmgr_session=deadbeef',
      device: 'dev-1'
    }),
    env
  );
  const payload = await again.json();
  assert.equal(payload.deduped, true);
  assert.equal(rows(env)[0].occurrences, 2, 'repeat bumps the counter');
});

test('owner gate: stranger and non-owner get 404, owner gets the list', async () => {
  const env = makeEnv();
  await handleErrorReport(
    postRequest({ page: '/app.html', action: 'load', msg: 'boom', device: 'dev-1' }),
    env
  );

  const anon = await handleErrorsList(
    getRequest('/api/errors/list'),
    env,
    new URL('https://x/api/errors/list')
  );
  assert.equal(anon.status, 404);

  const strangerCookie = await cookieFor(env, 'google:stranger', 'stranger@example.com');
  const stranger = await handleErrorsList(
    getRequest('/api/errors/list', strangerCookie),
    env,
    new URL('https://x/api/errors/list')
  );
  assert.equal(stranger.status, 404);

  const ownerCookie = await cookieFor(env, 'google:owner', OWNER_EMAIL);
  assert.equal(await isOwnerSession(getRequest('/api/errors/list', ownerCookie), env), true);
  const owner = await handleErrorsList(
    getRequest('/api/errors/list', ownerCookie),
    env,
    new URL('https://x/api/errors/list')
  );
  assert.equal(owner.status, 200);
  const data = await owner.json();
  assert.equal(data.ok, true);
  assert.equal(data.rows.length, 1);
  assert.equal(data.counts.open, 1);
});

test('manual close and reopen are owner-only and flip status', async () => {
  const env = makeEnv();
  await handleErrorReport(
    postRequest({ page: '/app.html', action: 'load', msg: 'boom', device: 'dev-1' }),
    env
  );
  const id = rows(env)[0].id;

  const strangerCookie = await cookieFor(env, 'google:stranger', 'stranger@example.com');
  const refused = await handleErrorsClose(
    postRequest({ id, status: 'closed' }, strangerCookie),
    env
  );
  assert.equal(refused.status, 404);

  const ownerCookie = await cookieFor(env, 'google:owner', OWNER_EMAIL);
  const closed = await handleErrorsClose(postRequest({ id, status: 'closed' }, ownerCookie), env);
  assert.equal(closed.status, 200);
  assert.equal(rows(env)[0].status, 'closed');
  assert.equal(rows(env)[0].closed_by, 'owner');

  const reopened = await handleErrorsClose(postRequest({ id, status: 'open' }, ownerCookie), env);
  assert.equal(reopened.status, 200);
  assert.equal(rows(env)[0].status, 'open');
  assert.equal(rows(env)[0].closed_by, null);
});

test('a success signal auto-closes only the same device and action', async () => {
  const env = makeEnv();
  await handleErrorReport(
    postRequest({
      page: '/calculator.html',
      action: 'POST /api/calc',
      msg: 'boom',
      device: 'dev-1'
    }),
    env
  );
  await handleErrorReport(
    postRequest({
      page: '/calculator.html',
      action: 'POST /api/calc',
      msg: 'boom',
      device: 'dev-2'
    }),
    env
  );

  // dev-2 succeeding must not close dev-1's row (they share one deduped row,
  // so the row keeps the FIRST device; a different device is a no-op).
  const other = await handleErrorReport(
    postRequest({ kind: 'ok', action: 'POST /api/calc', device: 'dev-9' }),
    env
  );
  assert.equal((await other.json()).closed, 0);
  assert.equal(rows(env)[0].status, 'open');

  const same = await handleErrorReport(
    postRequest({ kind: 'ok', action: 'POST /api/calc', device: 'dev-1' }),
    env
  );
  assert.equal((await same.json()).closed, 1);
  assert.equal(rows(env)[0].status, 'closed');
  assert.equal(rows(env)[0].closed_by, 'auto');
});

test('a recurrence reopens a closed row', async () => {
  const env = makeEnv();
  const body = { page: '/app.html', action: 'load', msg: 'boom', device: 'dev-1' };
  await handleErrorReport(postRequest(body), env);
  await handleErrorReport(postRequest({ kind: 'ok', action: 'load', device: 'dev-1' }), env);
  assert.equal(rows(env)[0].status, 'closed');

  await handleErrorReport(postRequest(body), env);
  assert.equal(rows(env)[0].status, 'open', 'a regression cannot stay closed');
  assert.equal(rows(env)[0].closed_by, null);
});

test('the resolve route cannot be turned into a logbook write', async () => {
  const env = makeEnv();
  const res = await handleErrorReport(
    postRequest({
      page: '/app.html',
      action: 'load',
      msg: 'should not be stored',
      device: 'dev-1'
    }),
    env,
    'ok'
  );
  assert.equal(res.status, 200);
  assert.equal(rows(env).length, 0);
});

test('retention deletes a closed row older than 90 days', async () => {
  const env = makeEnv();
  const old = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString();
  env.DB._raw
    .prepare(
      'INSERT INTO client_errors (id, ts, last_seen, page, action, msg, fingerprint, occurrences, status, closed_ts, closed_by, device, version) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)'
    )
    .run(
      'old-1',
      old,
      old,
      '/app.html',
      'load',
      'old',
      'fp-old',
      1,
      'closed',
      old,
      'owner',
      'd',
      'v'
    );
  await handleErrorReport(
    postRequest({ page: '/app.html', action: 'open', msg: 'fresh', device: 'dev-1' }),
    env
  );

  const result = await pruneErrors(env);
  assert.equal(result.deleted, 1);
  const remaining = rows(env);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].msg, 'fresh');
});

test('router wires the ingest route and enforces the same-origin gate', async () => {
  const env = makeEnv();
  const body = JSON.stringify({
    page: '/app.html',
    action: 'load',
    msg: 'via router',
    device: 'dev-r'
  });
  const sameOrigin = new Request('https://mymanagerworkspace.com/api/errors/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body
  });
  const okRes = await routeApi(sameOrigin, env, new URL(sameOrigin.url));
  assert.equal(okRes.status, 200);
  assert.equal(rows(env).length, 1, 'the route reaches the ingest handler');

  const crossOrigin = new Request('https://mymanagerworkspace.com/api/errors/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
    body
  });
  const refused = await routeApi(crossOrigin, env, new URL(crossOrigin.url));
  assert.equal(refused.status, 403);

  const list = new Request('https://mymanagerworkspace.com/api/errors/list', { method: 'GET' });
  const anonList = await routeApi(list, env, new URL(list.url));
  assert.equal(anonList.status, 404, 'the list route is owner-gated through the router');
});

test('a report carries its kind, and an unknown kind falls back to exception', async () => {
  const env = makeEnv();
  await handleErrorReport(
    postRequest({
      page: '/calculator.html',
      action: 'calculator',
      msg: 'Nothing on this line is priced in JMD yet.',
      kind: 'handled',
      device: 'dev-1'
    }),
    env
  );
  await handleErrorReport(
    postRequest({
      page: '/app.html',
      action: 'load',
      msg: 'boom',
      kind: 'not-a-real-kind',
      device: 'dev-1'
    }),
    env
  );
  const byMsg = {};
  rows(env).forEach(r => {
    byMsg[r.msg] = r.kind;
  });
  assert.equal(byMsg['Nothing on this line is priced in JMD yet.'], 'handled');
  assert.equal(byMsg['boom'], 'exception', 'an unknown kind is stored, never rejected');
});

test('the list returns the kind and filters by it; a recurrence relabels the row', async () => {
  const env = makeEnv();
  const body = {
    page: '/app.html',
    action: 'cloud-load',
    msg: 'This project is not linked to the account you are signed in with.',
    kind: 'handled',
    device: 'dev-1'
  };
  await handleErrorReport(postRequest(body), env);
  await handleErrorReport(postRequest({ ...body, kind: 'exception' }), env);

  const ownerCookie = await cookieFor(env, 'google:owner', OWNER_EMAIL);
  const list = await handleErrorsList(
    getRequest('/api/errors/list', ownerCookie),
    env,
    new URL('https://x/api/errors/list?status=all')
  );
  assert.equal(list.status, 200);
  const data = await list.json();
  assert.equal(data.rows.length, 1, 'the recurrence deduped into one row');
  assert.equal(data.rows[0].kind, 'exception', 'the latest report relabels the row');
  assert.equal(data.rows[0].occurrences, 2);

  const handledOnly = await handleErrorsList(
    getRequest('/api/errors/list', ownerCookie),
    env,
    new URL('https://x/api/errors/list?status=all&kind=handled')
  );
  const handledData = await handledOnly.json();
  assert.equal(handledData.rows.length, 0, 'the kind filter excludes the relabelled row');

  const exceptionOnly = await handleErrorsList(
    getRequest('/api/errors/list', ownerCookie),
    env,
    new URL('https://x/api/errors/list?status=all&kind=exception')
  );
  assert.equal((await exceptionOnly.json()).rows.length, 1);
});
