/* ============================================================
   SERVER-ENFORCED PROJECT LIFECYCLE (linked-sync release)
   ------------------------------------------------------------
   Pins the persisted lock rules at the handler level against a real
   in-memory SQLite (node:sqlite) and an etag-aware R2 mock:
     - normalisation and the explicit status vocabulary;
     - saving into a lock state (on-hold/completed/blocked/closed) locks;
     - a locked project refuses EVERY save (owner included) with 423 and
       never lets a snapshot's status unlock it;
     - an older client that omits status keeps the server status;
     - 100% task completion never locks;
     - only an explicit owner reopen unlocks, advances the revision and
       writes an audit row; non-owner and not-locked reopen are refused;
     - revision signals carry lifecycle metadata only when supplied.
   ============================================================ */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PROJECT_STATUSES,
  LOCKED_PROJECT_STATUSES,
  normaliseProjectStatus,
  isLockedStatus,
  lifecycleFromRow,
  readLifecycle,
  projectLockedResponse,
  guardProjectUnlocked
} from '../src/cloud/lifecycle.js';
import { hashOwnerCode, cloudReadState } from '../src/lib/http.js';
import {
  handleCloudSave,
  handleCloudReopen,
  cloudPushRevChangedIfCopies
} from '../src/cloud/projects.js';
import { Presence } from '../src/cloud/presence.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORIGIN = 'http://127.0.0.1';

class MockD1 {
  constructor() {
    this.db = new DatabaseSync(':memory:');
  }
  exec(sql) {
    this.db.exec(sql);
  }
  prepare(sql) {
    const self = this;
    const make = args => ({
      async first() {
        const row = self.db.prepare(sql).get(...args);
        return row === undefined ? null : row;
      },
      async all() {
        return { results: self.db.prepare(sql).all(...args) };
      },
      async run() {
        const r = self.db.prepare(sql).run(...args);
        return { meta: { changes: Number(r.changes || 0) }, success: true };
      }
    });
    const stmt = make([]);
    stmt.bind = (...args) => make(args);
    return stmt;
  }
}

class MockR2 {
  constructor() {
    this.store = new Map();
    this.seq = 0;
  }
  async get(key) {
    const cur = this.store.get(key);
    if (!cur) {
      return null;
    }
    return { etag: cur.etag, text: async () => cur.text };
  }
  async put(key, payload, options) {
    const cur = this.store.get(key);
    const only = options && options.onlyIf;
    if (only && only.etagMatches && (!cur || cur.etag !== only.etagMatches)) {
      const e = new Error('precondition failed');
      e.code = 10031;
      throw e;
    }
    if (only && only.etagDoesNotMatch === '*' && cur) {
      const e = new Error('precondition failed');
      e.code = 10031;
      throw e;
    }
    this.seq += 1;
    this.store.set(key, { text: String(payload), etag: 'e' + this.seq });
  }
}

function makeEnv() {
  const DB = new MockD1();
  DB.exec(`
    CREATE TABLE cloud_projects (
      project_id TEXT PRIMARY KEY,
      owner_code_hash TEXT,
      owner_code_salt TEXT,
      owner_code_fingerprint TEXT,
      owner_label TEXT,
      google_sub TEXT,
      google_name TEXT,
      owner_email TEXT,
      latest_r2_key TEXT,
      created_at TEXT,
      updated_at TEXT,
      last_owner_seen_at TEXT,
      deleted_at TEXT,
      auto_broadcast INTEGER DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      sync_mode TEXT NOT NULL DEFAULT 'auto'
    );
    CREATE TABLE cloud_changelog (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT,
      entry_type TEXT,
      actor_type TEXT,
      actor_label TEXT,
      section TEXT,
      diffs_json TEXT,
      snapshot_key TEXT,
      created_at TEXT,
      import_key TEXT,
      source_type TEXT,
      source_label TEXT,
      proposal_id INTEGER,
      key_id TEXT,
      change_set_id TEXT,
      diffs_key TEXT
    );
    CREATE TABLE offline_copies (project_id TEXT, device_id TEXT, last_pulled_at TEXT, last_cloud_rev TEXT);
    CREATE TABLE cloud_reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, status TEXT);
    CREATE TABLE cloud_adoptions (project_id TEXT, recipient_sub TEXT, role TEXT);
  `);
  for (const f of ['0046_project_lifecycle.sql']) {
    const sql = fs.readFileSync(path.join(ROOT, 'migrations', f), 'utf8');
    for (const stmt of sql.split(';')) {
      const clean = stmt
        .split('\n')
        .filter(l => !l.trim().startsWith('--'))
        .join('\n')
        .trim();
      if (!clean) {
        continue;
      }
      try {
        DB.exec(clean);
      } catch (e) {
        if (!/duplicate column/i.test(String(e && e.message))) {
          throw e;
        }
      }
    }
  }
  const signals = [];
  const env = {
    DB,
    R2: new MockR2(),
    PRESENCE: {
      idFromName: id => id,
      get: id => ({ fetch: async req => signals.push([id, await req.json()]) })
    },
    signals
  };
  return env;
}

async function seedProject(env, opts = {}) {
  const salt = 'salt-fixture';
  const code = 'OWNER-CODE-1234';
  const hash = await hashOwnerCode(code, salt);
  const now = '2026-01-01T00:00:00.000Z';
  env.DB.prepare(
    `INSERT INTO cloud_projects (project_id, owner_code_hash, owner_code_salt, owner_label, google_name, latest_r2_key, created_at, updated_at, status, sync_mode, locked, locked_at, lifecycle_rev)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
  )
    .bind(
      'p1',
      hash,
      salt,
      'Owner',
      'Owner',
      opts.key === undefined ? 'projects/p1/latest.json' : opts.key,
      now,
      now,
      opts.status || 'active',
      'auto',
      opts.locked ? 1 : 0,
      opts.locked ? now : null,
      opts.lifecycleRev || 0
    )
    .run();
  const state = {
    projectId: 'p1',
    status: opts.stateStatus || opts.status || 'active',
    revision: opts.revision || 1,
    updatedAt: opts.updatedAt || now,
    tasks: [{ id: 't1', name: 'One', status: 'todo' }],
    name: 'Fixture'
  };
  if (opts.key !== null) {
    await env.R2.put('projects/p1/latest.json', JSON.stringify(state), {
      onlyIf: { etagDoesNotMatch: '*' }
    });
  }
  return { code, state };
}

function saveRequest(body, code) {
  const headers = { 'Content-Type': 'application/json' };
  if (code) {
    headers['X-Owner-Code'] = code;
  }
  return new Request(ORIGIN + '/api/cloud/projects/p1/save', {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
}

function reopenRequest(body, code) {
  const headers = { 'Content-Type': 'application/json' };
  if (code) {
    headers['X-Owner-Code'] = code;
  }
  return new Request(ORIGIN + '/api/cloud/projects/p1/reopen', {
    method: 'POST',
    headers,
    body: JSON.stringify(body || {})
  });
}

function pushRev(env) {
  return (e, pid, now, actor, revision, meta) =>
    cloudPushRevChangedIfCopies(e, pid, now, actor, revision, meta);
}

async function projectRow(env) {
  return env.DB.prepare('SELECT * FROM cloud_projects WHERE project_id = ?').bind('p1').first();
}

async function storedState(env) {
  const row = await projectRow(env);
  return cloudReadState(env, row.latest_r2_key, row.owner_code_hash, row.owner_code_salt);
}

test('status vocabulary includes explicit Blocked and Closed and the lock set', () => {
  assert.deepEqual(PROJECT_STATUSES, [
    'active',
    'planning',
    'on-hold',
    'completed',
    'blocked',
    'closed'
  ]);
  assert.deepEqual(LOCKED_PROJECT_STATUSES, ['on-hold', 'completed', 'blocked', 'closed']);
  assert.equal(normaliseProjectStatus('Blocked'), 'blocked');
  assert.equal(normaliseProjectStatus('unknown', null), null);
  assert.equal(normaliseProjectStatus(undefined), 'active');
  assert.equal(isLockedStatus('closed'), true);
  assert.equal(isLockedStatus('planning'), false);
});

test('lifecycleFromRow never infers a lock from status alone; readLifecycle tolerates missing columns', async () => {
  assert.equal(lifecycleFromRow({ status: 'on-hold', locked: 0 }).locked, false);
  assert.equal(lifecycleFromRow({ status: 'on-hold', locked: 1 }).locked, true);
  const env = makeEnv();
  await seedProject(env, { status: 'active' });
  const lc = await readLifecycle(env, 'p1');
  assert.equal(lc.locked, false);
  assert.equal(lc.status, 'active');
  const legacy = new MockD1();
  legacy.exec(
    "CREATE TABLE cloud_projects (project_id TEXT PRIMARY KEY, status TEXT); INSERT INTO cloud_projects VALUES ('p1','on-hold');"
  );
  const old = await readLifecycle({ DB: legacy }, 'p1');
  assert.equal(old.locked, false);
  assert.equal(old.status, 'on-hold');
});

test('locked response is a 423 with an actionable message', async () => {
  const res = projectLockedResponse({ status: 'on-hold', lockedAt: 'x' });
  assert.equal(res.status, 423);
  const body = await res.json();
  assert.equal(body.code, 'project_locked');
  assert.equal(body.locked, true);
  assert.equal(body.status, 'on-hold');
  assert.match(body.message, /locked/i);
  assert.match(body.message, /owner/i);
  const env = makeEnv();
  await seedProject(env, { status: 'completed', locked: true });
  const guard = await guardProjectUnlocked(env, 'p1');
  assert.equal(guard.status, 423);
});

test('saving into on-hold locks the project and records an audit row', async () => {
  const env = makeEnv();
  const { code, state } = await seedProject(env, { status: 'active' });
  const next = { ...state, status: 'on-hold', revision: 1 };
  const res = await handleCloudSave(
    saveRequest({ state: next, baseRevision: 1 }, code),
    env,
    'p1',
    pushRev(env)
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.status, 'on-hold');
  assert.equal(body.locked, true);
  const row = await projectRow(env);
  assert.equal(row.locked, 1);
  assert.equal(row.status, 'on-hold');
  const audit = (
    await env.DB.prepare(
      'SELECT action, from_status, to_status FROM cloud_project_lifecycle WHERE project_id = ?'
    )
      .bind('p1')
      .all()
  ).results;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].action, 'locked');
  assert.equal(audit[0].to_status, 'on-hold');
  const sig = env.signals.find(s => s[1].type === 'rev-changed');
  assert.equal(sig[1].locked, true);
  assert.equal(sig[1].status, 'on-hold');
  assert.equal(sig[1].event, 'lifecycle');
});

test('a locked project refuses every save, even the owner trying to set active', async () => {
  const env = makeEnv();
  const { code, state } = await seedProject(env, { status: 'closed', locked: true });
  const before = (await projectRow(env)).latest_r2_key;
  const res = await handleCloudSave(
    saveRequest({ state: { ...state, status: 'active', name: 'hack' }, baseRevision: 1 }, code),
    env,
    'p1',
    pushRev(env)
  );
  assert.equal(res.status, 423);
  const body = await res.json();
  assert.equal(body.code, 'project_locked');
  const row = await projectRow(env);
  assert.equal(row.locked, 1);
  assert.equal(row.status, 'closed');
  assert.equal(row.latest_r2_key, before);
  const stored = await storedState(env);
  assert.equal(stored.name, 'Fixture');
  assert.equal(stored.status, 'closed');
});

test('an older client omitting status keeps the server status; 100% tasks never lock', async () => {
  const env = makeEnv();
  const { code, state } = await seedProject(env, { status: 'planning' });
  const next = {
    ...state,
    name: 'Edited',
    tasks: [{ id: 't1', name: 'One', status: 'completed' }],
    revision: 1
  };
  delete next.status;
  const res = await handleCloudSave(
    saveRequest({ state: next, baseRevision: 1 }, code),
    env,
    'p1',
    pushRev(env)
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'planning');
  assert.equal(body.locked, false);
  const row = await projectRow(env);
  assert.equal(row.status, 'planning');
  assert.equal(row.locked, 0);
  const stored = await storedState(env);
  assert.equal(stored.status, 'planning');
  assert.equal(stored.name, 'Edited');
});

test('a stale base revision still gets 409 stale_revision before any lifecycle write', async () => {
  const env = makeEnv();
  const { code, state } = await seedProject(env, { status: 'active', revision: 4 });
  const res = await handleCloudSave(
    saveRequest({ state: { ...state, status: 'closed' }, baseRevision: 2 }, code),
    env,
    'p1',
    pushRev(env)
  );
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.code, 'stale_revision');
  const row = await projectRow(env);
  assert.equal(row.locked, 0);
  assert.equal(row.status, 'active');
});

test('only an explicit owner reopen unlocks, bumps revision and is audited', async () => {
  const env = makeEnv();
  const { code, state } = await seedProject(env, {
    status: 'on-hold',
    stateStatus: 'on-hold',
    locked: true,
    revision: 3,
    lifecycleRev: 1
  });
  const anon = await handleCloudReopen(reopenRequest({}, null), env, 'p1');
  assert.equal(anon.status, 403);
  const bad = await handleCloudReopen(reopenRequest({ status: 'closed' }, code), env, 'p1');
  assert.equal(bad.status, 400);
  const ok = await handleCloudReopen(reopenRequest({ status: 'active' }, code), env, 'p1');
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.ok, true);
  assert.equal(body.locked, false);
  assert.equal(body.status, 'active');
  assert.equal(body.revision, 4);
  const row = await projectRow(env);
  assert.equal(row.locked, 0);
  assert.equal(row.status, 'active');
  assert.equal(row.locked_at, null);
  const stored = await storedState(env);
  assert.equal(stored.status, 'active');
  assert.equal(stored.revision, 4);
  assert.deepEqual(stored.tasks, state.tasks);
  const audit = (
    await env.DB.prepare(
      "SELECT action, from_status, to_status FROM cloud_project_lifecycle WHERE project_id = 'p1' AND action = 'reopened'"
    ).all()
  ).results;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].from_status, 'on-hold');
  assert.equal(audit[0].to_status, 'active');
  const sig = env.signals.find(s => s[1].event === 'lifecycle');
  assert.equal(sig[1].locked, false);
  const again = await handleCloudReopen(reopenRequest({ status: 'active' }, code), env, 'p1');
  assert.equal(again.status, 409);
  assert.equal((await again.json()).code, 'not_locked');
});

test('presence revision signals carry lifecycle metadata only when supplied', async () => {
  const sent = [];
  const socket = att => ({
    deserializeAttachment: () => att,
    send: text => sent.push(JSON.parse(text))
  });
  const presence = new Presence(
    { getWebSockets: () => [socket({ authed: true, revisionOnly: true })] },
    {}
  );
  await presence.fetch(
    new Request(ORIGIN + '/broadcast', {
      method: 'POST',
      body: JSON.stringify({
        type: 'rev-changed',
        revision: 11,
        event: 'lifecycle',
        status: 'closed',
        locked: true,
        extra: 'omit'
      })
    })
  );
  await presence.fetch(
    new Request(ORIGIN + '/broadcast', {
      method: 'POST',
      body: JSON.stringify({ type: 'rev-changed', revision: 12 })
    })
  );
  assert.deepEqual(sent, [
    { type: 'rev-changed', revision: 11, event: 'lifecycle', status: 'closed', locked: true },
    { type: 'rev-changed', revision: 12 }
  ]);
});
