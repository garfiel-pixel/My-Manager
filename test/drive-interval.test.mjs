import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function storage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) || null,
    setItem: (k, v) => values.set(k, v),
    removeItem: k => values.delete(k),
    key: i => Array.from(values.keys())[i],
    get length() {
      return values.size;
    }
  };
}

function fixture() {
  const localStorage = storage(),
    sessionStorage = storage();
  const status = {},
    uploads = [];
  let now = Date.UTC(2027, 0, 1);
  const mock = { ok: true, existing: false };
  const elements = { 'drive-sync-status': status, 'btn-drive-backup': {} };
  const sandbox = {
    localStorage,
    sessionStorage,
    Blob,
    FormData,
    Date: class extends Date {
      constructor(...a) {
        super(...(a.length ? a : [now]));
      }
      static now() {
        return now;
      }
    },
    document: {
      readyState: 'loading',
      addEventListener() {},
      getElementById: id => elements[id],
      querySelectorAll: () => [],
      querySelector: () => null
    },
    addEventListener() {},
    setInterval(fn, ms) {
      mock.tick = fn;
      mock.interval = ms;
      return 1;
    },
    clearInterval() {
      mock.tick = null;
    },
    navigator: { onLine: true },
    async fetch(url, options) {
      if (url.startsWith('https://www.googleapis.com/drive/v3/files?'))
        return Response.json({ files: mock.existing ? [{ id: 'sample' }] : [] });
      if (url.endsWith('/sample?alt=media')) {
        return Response.json({ app: 'mymanager', kind: 'workspace-backup', data: mock.data });
      }
      const upload = new URL(url);
      assert.equal(upload.origin, 'https://www.googleapis.com');
      assert.ok(
        ['/upload/drive/v3/files', '/upload/drive/v3/files/sample'].includes(upload.pathname)
      );
      uploads.push({
        url,
        method: options.method,
        body: JSON.parse(await options.body.get('file').text())
      });
      return Response.json(mock.ok ? { id: 'sample' } : {});
    }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(
    readFileSync(new URL('../js/mmgr-google-auth.js', import.meta.url), 'utf8'),
    sandbox
  );
  localStorage.setItem('mmgr_state_sample', 'sample workspace');
  return {
    api: sandbox.MMGR.GoogleAuth,
    localStorage,
    status,
    uploads,
    mock,
    advance: mins => {
      now += mins * 60000;
    },
    connect() {
      sessionStorage.setItem('mmgr_drive_token', 'synthetic-test-value');
      sessionStorage.setItem('mmgr_drive_token_exp', String(now + 86400000));
    }
  };
}
for (const interval of ['15', '30', '60']) {
  test('Drive interval ' + interval + ' creates then updates a confirmed backup', async () => {
    const f = fixture();
    f.connect();
    f.api.setAutoInterval(interval);
    assert.equal(f.mock.interval, 60000);
    assert.equal(await f.api.runAutoBackupCheck(), true);
    assert.equal(f.uploads[0].method, 'POST');
    assert.equal(f.uploads[0].body.data.mmgr_state_sample, 'sample workspace');
    f.mock.existing = true;
    f.advance(Number(interval) - 1);
    assert.equal(await f.api.runAutoBackupCheck(), false);
    f.advance(1);
    assert.equal(await f.api.runAutoBackupCheck(), true);
    assert.equal(f.uploads[1].method, 'PATCH');
    assert.match(f.uploads[1].url, /files\/sample\?/);
    f.api.setAutoInterval('off');
    assert.equal(f.mock.tick, null);
    f.advance(90);
    assert.equal(await f.api.runAutoBackupCheck(), false);
    assert.equal(f.uploads.length, 2);
  });
}
test('Drive cannot report success without authorization or a confirmed file ID', async () => {
  const f = fixture();
  f.api.setAutoInterval('15');
  assert.equal(await f.api.runAutoBackupCheck(), false);
  assert.match(f.status.textContent, /connect Google Drive/i);
  assert.equal(f.uploads.length, 0);
  f.connect();
  f.mock.ok = false;
  assert.equal(await f.api.runAutoBackupCheck(), false);
  assert.equal(f.localStorage.getItem('mmgr_drive_last'), null);
  assert.match(f.status.textContent, /retry/);
  f.mock.ok = true;
  assert.equal(await f.api.runAutoBackupCheck(), true);
});

test('Drive restore rolls back overwritten and newly added keys on storage failure', async () => {
  const f = fixture();
  f.connect();
  f.mock.existing = true;
  f.mock.data = {
    mmgr_state_sample: 'updated',
    mmgr_state_new: 'new',
    mmgr_state_full: 'over quota'
  };
  const write = f.localStorage.setItem;
  f.localStorage.setItem = (key, value) => {
    if (key === 'mmgr_state_full') {
      throw new Error('storage full');
    }
    write(key, value);
  };
  await assert.rejects(f.api.restoreFromDrive(), /Previous data kept/);
  assert.equal(f.localStorage.getItem('mmgr_state_sample'), 'sample workspace');
  assert.equal(f.localStorage.getItem('mmgr_state_new'), null);
});

test('Drive restore validates all entries before writing and ignores device preferences', async () => {
  const f = fixture();
  f.connect();
  f.mock.existing = true;
  f.mock.data = { mmgr_state_sample: 'updated', mmgr_state_bad: {} };
  await assert.rejects(f.api.restoreFromDrive(), /Nothing changed/);
  assert.equal(f.localStorage.getItem('mmgr_state_sample'), 'sample workspace');
  f.mock.data = { mmgr_state_sample: 'updated', mmgr_theme: 'dark' };
  assert.equal((await f.api.restoreFromDrive()).written, 1);
  assert.equal(f.localStorage.getItem('mmgr_state_sample'), 'updated');
  assert.equal(f.localStorage.getItem('mmgr_theme'), null);
});
