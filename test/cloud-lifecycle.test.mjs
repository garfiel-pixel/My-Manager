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
import {
  hashOwnerCode,
  cloudReadState,
  SESSION_COOKIE,
  signSession,
  sessionKey
} from '../src/lib/http.js';
import {
  handleCloudSave,
  handleCloudLoad,
  handleCloudReopen,
  cloudPushRevChangedIfCopies
} from '../src/cloud/projects.js';
import {
  handleReviewAccept,
  handleChangeSetAccept,
  autoAcceptMcpProposal
} from '../src/reviews.js';
import { handleCloudChangelogImport, handleCloudChangelogRevert } from '../src/cloud/changelog.js';
import {
  handlePhotoUpload,
  handlePhotoDelete,
  handlePhotoBundleUpdate,
  handlePhotoBundleDelete
} from '../src/cloud/photos.js';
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
        return {
          meta: { changes: Number(r.changes || 0), last_row_id: Number(r.lastInsertRowid || 0) },
          success: true
        };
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
    CREATE TABLE cloud_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT,
      proposal_type TEXT,
      source_type TEXT,
      source_label TEXT,
      editor_code_id INTEGER,
      scope TEXT,
      submitted_json TEXT,
      diffs_json TEXT,
      ops_json TEXT,
      status TEXT,
      proposed_at TEXT,
      decided_at TEXT,
      change_set_id TEXT
    );
    CREATE TABLE cloud_adoptions (
      project_id TEXT,
      recipient_sub TEXT,
      editor_code_id INTEGER,
      role TEXT,
      created_at TEXT,
      updated_at TEXT
    );
    CREATE TABLE cloud_team_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT,
      invitee_email TEXT,
      role TEXT,
      scope TEXT,
      perm TEXT,
      status TEXT,
      expires_at TEXT,
      accepted_at TEXT,
      access_expires_at TEXT,
      budget_approver INTEGER DEFAULT 0
    );
    CREATE TABLE cloud_editor_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT,
      role TEXT,
      code_salt TEXT,
      code_hash TEXT,
      label TEXT,
      scope TEXT,
      active INTEGER
    );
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
    SESSION_SECRET: 'test-session-secret',
    R2: new MockR2(),
    PRESENCE: {
      idFromName: id => id,
      get: id => ({ fetch: async req => signals.push([id, await req.json()]) })
    },
    signals
  };
  return env;
}

function seedRow(env, hash, salt, opts) {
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
      'projects/p1/latest.json',
      now,
      now,
      opts.status || 'active',
      'auto',
      opts.locked ? 1 : 0,
      opts.locked ? now : null,
      opts.lifecycleRev || 0
    )
    .run();
  return now;
}

async function seedProject(env, opts = {}) {
  const salt = 'salt-fixture';
  const code = 'OWNER-CODE-1234';
  const hash = await hashOwnerCode(code, salt);
  const now = seedRow(env, hash, salt, opts);
  const state = {
    projectId: 'p1',
    status: opts.stateStatus || opts.status || 'active',
    revision: opts.revision || 1,
    updatedAt: now,
    tasks: [{ id: 't1', name: 'One', status: 'todo' }],
    name: 'Fixture'
  };
  await env.R2.put('projects/p1/latest.json', JSON.stringify(state), {
    onlyIf: { etagDoesNotMatch: '*' }
  });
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

function ownerPost(path, code, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (code) {
    headers['X-Owner-Code'] = code;
  }
  return new Request(ORIGIN + path, {
    method: 'POST',
    headers,
    body: JSON.stringify(body || {})
  });
}

async function managerCookie(env) {
  const key = await sessionKey(env);
  return (
    SESSION_COOKIE +
    '=' +
    (await signSession(
      {
        sub: 'google-manager',
        email: 'manager@example.com',
        exp: Math.floor(Date.now() / 1000) + 3600
      },
      key
    ))
  );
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
    cloudPushRevChangedIfCopies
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
    cloudPushRevChangedIfCopies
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
    cloudPushRevChangedIfCopies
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
    cloudPushRevChangedIfCopies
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

test('a failed conditional R2 write cannot acknowledge or leave a lock', async () => {
  const env = makeEnv();
  const { code, state } = await seedProject(env);
  env.R2.put = async () => null;
  const response = await handleCloudSave(
    saveRequest({ state: { ...state, status: 'closed' }, baseRevision: 1 }, code),
    env,
    'p1'
  );
  assert.equal(response.status, 409);
  assert.equal((await projectRow(env)).locked, 0);
  assert.equal((await storedState(env)).revision, 1);
  assert.equal(env.signals.length, 0);
});

test('an ordinary save on a migrated completed record preserves its unlocked state', async () => {
  const env = makeEnv();
  const { code, state } = await seedProject(env, { status: 'completed' });
  const response = await handleCloudSave(saveRequest({ state, baseRevision: 1 }, code), env, 'p1');
  assert.equal(response.status, 200);
  assert.equal((await projectRow(env)).locked, 0);
});

test('a D1 outage cannot be mistaken for an unlocked project', async () => {
  const env = {
    DB: {
      prepare() {
        throw Error('unavailable');
      }
    }
  };
  await assert.rejects(guardProjectUnlocked(env, 'p1'), /unavailable/);
});

test('a thrown storage failure rolls back a lock and reports busy', async () => {
  const env = makeEnv();
  const { code, state } = await seedProject(env, { status: 'active' });
  env.R2.put = async () => {
    throw new Error('R2 unavailable');
  };
  const res = await handleCloudSave(
    saveRequest({ state: { ...state, status: 'closed' }, baseRevision: 1 }, code),
    env,
    'p1',
    cloudPushRevChangedIfCopies
  );
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'busy');
  const row = await projectRow(env);
  assert.equal(row.locked, 0);
  assert.equal(row.status, 'active');
  assert.equal((await storedState(env)).revision, 1);
  assert.equal(env.signals.length, 0);
  const audit = await env.DB.prepare('SELECT COUNT(*) AS c FROM cloud_project_lifecycle').first();
  assert.equal(Number(audit.c), 0);
});

test('a lock that lands during a save wins and the stale save is refused', async () => {
  const env = makeEnv();
  const { code, state } = await seedProject(env, { status: 'active' });
  const realPut = env.R2.put.bind(env.R2);
  let raced = false;
  env.R2.put = async (key, payload, options) => {
    if (!raced) {
      raced = true;
      await env.DB.prepare(
        "UPDATE cloud_projects SET status = 'closed', locked = 1, locked_at = '2026-01-02T00:00:00.000Z', lifecycle_rev = 1 WHERE project_id = 'p1'"
      ).run();
      env.R2.seq += 1;
      env.R2.store.set(key, {
        text: JSON.stringify({
          ...state,
          status: 'closed',
          revision: 2,
          name: 'Locked elsewhere'
        }),
        etag: 'e' + env.R2.seq
      });
    }
    return realPut(key, payload, options);
  };
  const res = await handleCloudSave(
    saveRequest({ state: { ...state, name: 'Stale save' }, baseRevision: 1 }, code),
    env,
    'p1',
    cloudPushRevChangedIfCopies
  );
  assert.equal(res.status, 423);
  assert.equal((await res.json()).code, 'project_locked');
  const row = await projectRow(env);
  assert.equal(row.locked, 1);
  assert.equal(row.status, 'closed');
  const stored = await storedState(env);
  assert.equal(stored.name, 'Locked elsewhere');
  assert.equal(stored.revision, 2);
  assert.equal(env.signals.length, 0);
});

test('a lifecycle change whose snapshot loses the etag is rolled back', async () => {
  const env = makeEnv();
  const { code, state } = await seedProject(env, { status: 'active' });
  const realPut = env.R2.put.bind(env.R2);
  let raced = false;
  env.R2.put = async (key, payload, options) => {
    if (!raced) {
      raced = true;
      env.R2.seq += 1;
      env.R2.store.set(key, {
        text: JSON.stringify({ ...state, revision: 2, name: 'Other writer' }),
        etag: 'e' + env.R2.seq
      });
    }
    return realPut(key, payload, options);
  };
  const res = await handleCloudSave(
    saveRequest({ state: { ...state, status: 'closed' }, baseRevision: 1 }, code),
    env,
    'p1',
    cloudPushRevChangedIfCopies
  );
  assert.equal(res.status, 409);
  assert.equal((await res.json()).code, 'busy');
  const row = await projectRow(env);
  assert.equal(row.locked, 0);
  assert.equal(row.status, 'active');
  const stored = await storedState(env);
  assert.equal(stored.name, 'Other writer');
  assert.equal(stored.revision, 2);
  assert.equal(env.signals.length, 0);
  const audit = await env.DB.prepare('SELECT COUNT(*) AS c FROM cloud_project_lifecycle').first();
  assert.equal(Number(audit.c), 0);
});

test('a failed reopen snapshot keeps the lock and records nothing', async () => {
  const env = makeEnv();
  const { code } = await seedProject(env, {
    status: 'on-hold',
    stateStatus: 'on-hold',
    locked: true,
    revision: 3,
    lifecycleRev: 1
  });
  const realPut = env.R2.put.bind(env.R2);
  env.R2.put = async () => null;
  const failed = await handleCloudReopen(reopenRequest({ status: 'active' }, code), env, 'p1');
  assert.equal(failed.status, 503);
  assert.equal((await failed.json()).code, 'reopen_failed');
  let row = await projectRow(env);
  assert.equal(row.locked, 1);
  assert.equal(row.status, 'on-hold');
  assert.ok(row.locked_at);
  assert.equal((await storedState(env)).status, 'on-hold');
  assert.equal(env.signals.length, 0);
  const audit = await env.DB.prepare(
    "SELECT COUNT(*) AS c FROM cloud_project_lifecycle WHERE action = 'reopened'"
  ).first();
  assert.equal(Number(audit.c), 0);
  env.R2.put = async () => {
    throw new Error('R2 down');
  };
  const thrown = await handleCloudReopen(reopenRequest({ status: 'active' }, code), env, 'p1');
  assert.equal(thrown.status, 503);
  row = await projectRow(env);
  assert.equal(row.locked, 1);
  assert.equal(row.status, 'on-hold');
  assert.equal(env.signals.length, 0);
  env.R2.put = realPut;
  const ok = await handleCloudReopen(reopenRequest({ status: 'active' }, code), env, 'p1');
  assert.equal(ok.status, 200);
  assert.equal((await projectRow(env)).locked, 0);
  assert.equal((await storedState(env)).status, 'active');
  assert.equal(env.signals.length, 1);
});

test('an interrupted reopen heals from D1 and a stale snapshot cannot relock', async () => {
  const env = makeEnv();
  const { code, state } = await seedProject(env, {
    status: 'active',
    stateStatus: 'completed',
    revision: 4
  });
  const loadReq = new Request(ORIGIN + '/api/cloud/projects/p1/load', {
    headers: { 'X-Owner-Code': code }
  });
  const loaded = await handleCloudLoad(loadReq, env, 'p1');
  assert.equal(loaded.status, 200);
  const loadedBody = await loaded.json();
  assert.equal(loadedBody.status, 'active');
  assert.equal(loadedBody.locked, false);
  assert.equal(loadedBody.state.status, 'active');
  const res = await handleCloudSave(
    saveRequest(
      { state: { ...state, status: 'completed', name: 'Stale device' }, baseRevision: 4 },
      code
    ),
    env,
    'p1',
    cloudPushRevChangedIfCopies
  );
  assert.equal(res.status, 200);
  const out = await res.json();
  assert.equal(out.status, 'active');
  assert.equal(out.locked, false);
  assert.equal(out.revision, 5);
  const row = await projectRow(env);
  assert.equal(row.status, 'active');
  assert.equal(row.locked, 0);
  const stored = await storedState(env);
  assert.equal(stored.status, 'active');
  assert.equal(stored.name, 'Stale device');
  const late = await handleCloudSave(
    saveRequest(
      {
        state: { ...state, revision: 4, status: 'completed', name: 'Late stale device' },
        baseRevision: 4
      },
      code
    ),
    env,
    'p1'
  );
  assert.equal(late.status, 409);
  assert.equal((await late.json()).code, 'stale_revision');
  assert.equal((await storedState(env)).name, 'Stale device');
});

test('a save without baseRevision cannot change the lifecycle status', async () => {
  const env = makeEnv();
  const { code, state } = await seedProject(env, { status: 'active' });
  const res = await handleCloudSave(
    saveRequest({ state: { ...state, status: 'closed', name: 'Older client' } }, code),
    env,
    'p1'
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'active');
  assert.equal(body.locked, false);
  const row = await projectRow(env);
  assert.equal(row.status, 'active');
  assert.equal(row.locked, 0);
});

test('a manager cannot lock through a stale status and cannot reopen', async () => {
  const env = makeEnv();
  const { state } = await seedProject(env, { status: 'active', revision: 3 });
  env.DB.prepare(
    "INSERT INTO cloud_team_members (project_id, invitee_email, role, scope, perm, status) VALUES ('p1','manager@example.com','manager','[]',NULL,'active')"
  ).run();
  const cookie = await managerCookie(env);
  const saveReq = body =>
    new Request(ORIGIN + '/api/cloud/projects/p1/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body)
    });
  const stale = await handleCloudSave(
    saveReq({ state: { ...state, status: 'closed' } }),
    env,
    'p1'
  );
  assert.equal(stale.status, 200);
  const staleBody = await stale.json();
  assert.equal(staleBody.actor, 'manager');
  assert.equal(staleBody.status, 'active');
  assert.equal(staleBody.locked, false);
  assert.equal((await projectRow(env)).locked, 0);
  const current = await storedState(env);
  const deliberate = await handleCloudSave(
    saveReq({
      state: { ...current, status: 'closed' },
      baseRevision: current.revision
    }),
    env,
    'p1'
  );
  assert.equal(deliberate.status, 200);
  const deliberateBody = await deliberate.json();
  assert.equal(deliberateBody.locked, true);
  assert.equal(deliberateBody.status, 'closed');
  assert.equal((await projectRow(env)).locked, 1);
  const reopen = await handleCloudReopen(
    new Request(ORIGIN + '/api/cloud/projects/p1/reopen', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ status: 'active' })
    }),
    env,
    'p1'
  );
  assert.equal(reopen.status, 403);
  assert.equal((await projectRow(env)).locked, 1);
});

test('locked projects refuse proposals, changelog writes and photo edits', async () => {
  const env = makeEnv();
  const { code } = await seedProject(env, {
    status: 'closed',
    stateStatus: 'closed',
    locked: true,
    revision: 2
  });
  const reviewIns = await env.DB.prepare(
    "INSERT INTO cloud_reviews (project_id, proposal_type, source_type, source_label, scope, status, change_set_id) VALUES ('p1','save','api','API key','[\"wbs\"]','pending','cs_1')"
  ).run();
  const reviewId = Number(reviewIns.meta.last_row_id);
  const accept = await handleReviewAccept(ownerPost('/accept', code, {}), env, 'p1', reviewId);
  assert.equal(accept.status, 423);
  assert.equal((await accept.json()).code, 'project_locked');
  const setAccept = await handleChangeSetAccept(
    ownerPost('/changeset/accept', code, {}),
    env,
    'p1',
    'cs_1'
  );
  assert.equal(setAccept.status, 423);
  const auto = await autoAcceptMcpProposal(env, 'p1', reviewId);
  assert.deepEqual(auto, { ok: false, skipped: 'project_locked' });
  const reviewRow = await env.DB.prepare('SELECT status FROM cloud_reviews WHERE id = ?')
    .bind(reviewId)
    .first();
  assert.equal(reviewRow.status, 'pending');
  const importRes = await handleCloudChangelogImport(
    ownerPost('/changelog/import', code, { entries: [{ localId: 'l1' }] }),
    env,
    'p1'
  );
  assert.equal(importRes.status, 423);
  const revertRes = await handleCloudChangelogRevert(
    ownerPost('/changelog/1/revert', code, {}),
    env,
    'p1',
    1
  );
  assert.equal(revertRes.status, 423);
  const photoHeaders = { 'X-Owner-Code': code };
  const upload = await handlePhotoUpload(
    new Request(ORIGIN + '/api/cloud/projects/p1/photos', {
      method: 'POST',
      headers: photoHeaders
    }),
    env,
    'p1'
  );
  assert.equal(upload.status, 423);
  const del = await handlePhotoDelete(
    new Request(ORIGIN + '/api/cloud/projects/p1/photos/ph1', {
      method: 'DELETE',
      headers: photoHeaders
    }),
    env,
    'p1',
    'ph1'
  );
  assert.equal(del.status, 423);
  const bundleUpdate = await handlePhotoBundleUpdate(
    new Request(ORIGIN + '/api/cloud/projects/p1/photo-bundles/bundle_123', {
      method: 'PATCH',
      headers: photoHeaders
    }),
    env,
    'p1',
    'bundle_123'
  );
  assert.equal(bundleUpdate.status, 423);
  const bundleDelete = await handlePhotoBundleDelete(
    new Request(ORIGIN + '/api/cloud/projects/p1/photo-bundles/bundle_123', {
      method: 'DELETE',
      headers: photoHeaders
    }),
    env,
    'p1',
    'bundle_123'
  );
  assert.equal(bundleDelete.status, 423);
  const stored = await storedState(env);
  assert.equal(stored.revision, 2);
  assert.equal(stored.status, 'closed');
});

test('revoked and read-only credentials keep their own refusals', async () => {
  const env = makeEnv();
  const { state } = await seedProject(env, {
    status: 'closed',
    stateStatus: 'closed',
    locked: true,
    revision: 2
  });
  const editorCode = 'EDITOR-CODE-1234';
  const salt = 'editor-salt';
  const hash = await hashOwnerCode(editorCode, salt);
  const ins = await env.DB.prepare(
    "INSERT INTO cloud_editor_codes (project_id, role, code_salt, code_hash, label, scope, active) VALUES ('p1','editor',?,?,'Editor','[\"wbs\"]',0)"
  )
    .bind(salt, hash)
    .run();
  const editorSave = () =>
    new Request(ORIGIN + '/api/cloud/projects/p1/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Editor-Code': editorCode },
      body: JSON.stringify({ state: { ...state, name: 'Editor edit' }, baseRevision: 2 })
    });
  const revoked = await handleCloudSave(editorSave(), env, 'p1');
  assert.equal(revoked.status, 403);
  await env.DB.prepare('UPDATE cloud_editor_codes SET active = 1 WHERE id = ?')
    .bind(ins.meta.last_row_id)
    .run();
  const locked = await handleCloudSave(editorSave(), env, 'p1');
  assert.equal(locked.status, 423);
  const viewer = await handleCloudSave(
    new Request(ORIGIN + '/api/cloud/projects/p1/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-View-Code': 'VIEW-CODE-1234' },
      body: JSON.stringify({ state, baseRevision: 2 })
    }),
    env,
    'p1'
  );
  assert.equal(viewer.status, 403);
});
