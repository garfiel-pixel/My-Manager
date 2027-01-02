import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
function fixture(records = []) {
  const read = file => readFileSync(new URL('../js/' + file, import.meta.url), 'utf8');
  const storage = new Map([['mmgr_admin_projects', JSON.stringify(records)]]);
  const ctx = vm.createContext({
    localStorage: { getItem: k => storage.get(k) || null, setItem: (k, v) => storage.set(k, v) },
    setStatus() {},
    notify() {},
    renderCardsIfPresent() {},
    window: { MMGR: {} }
  });
  for (const [file, names] of [
    ['mmgr-utils.js', ['protectLocal']],
    ['mmgr-cloud-dash.js', ['openDeviceId', 'unlinkedLocal', 'ownerDeviceId', 'saveOfflineCopy']]
  ]) {
    const source = read(file);
    for (const name of names) {
      const i = source.search(new RegExp('^  (async )?function ' + name + '[(]', 'm'));
      assert.ok(i >= 0);
      vm.runInContext(source.slice(i, source.indexOf('\n  }', i) + 4), ctx);
    }
  }
  ctx.window.MMGR.Utils = ctx;
  ctx.fetch = async () => ({
    ok: true,
    json: async () => ({ ok: true, state: { status: 'completed', revision: 29 } })
  });
  return { ctx, storage };
}
test('cloud card uses original device ID and respects pending work under either key', () => {
  const { ctx, storage } = fixture([{ id: 'job' }]);
  storage.set('mmgr_cloud_id_job', 'job-2');
  assert.equal(ctx.openDeviceId('job-2', {}), 'job');
  assert.equal(ctx.openDeviceId('job-2', { teamRole: 'manager' }), 'job-2');
  for (const id of ['job', 'job-2']) {
    const key = 'mmgr_unsynced_' + id;
    storage.set(key, 'pending');
    assert.equal(
      ctx.protectLocal('job', { revision: 29 }, () => {}, 'job-2'),
      true
    );
    storage.delete(key);
  }
  storage.set('mmgr_state_job', JSON.stringify({ revision: 30 }));
  assert.equal(
    ctx.protectLocal('job', { revision: 29 }, () => {}, 'job-2'),
    true
  );
});
test('restoring on a fresh device keeps project status, link and revision', async () => {
  const { ctx, storage } = fixture();
  await ctx.saveOfflineCopy('job-2');
  const [p] = JSON.parse(storage.get('mmgr_admin_projects'));
  assert.equal(p.status, 'completed');
  assert.equal(p.cloudId, 'job-2');
  assert.equal(p.cloudOwnerCode, 'session');
  assert.equal(JSON.parse(storage.get('mmgr_state_job-2')).revision, 29);
});
test('save offline copy refuses duplicates, ambiguous links and scoped responses', async () => {
  const { ctx, storage } = fixture([{ id: 'job', cloudId: 'job-2' }]);
  await ctx.saveOfflineCopy('job-2');
  assert.equal(storage.has('mmgr_state_job-2'), false);
  storage.set(
    'mmgr_admin_projects',
    JSON.stringify([{ id: 'job', cloudId: 'job-2' }, { id: 'job-2' }])
  );
  assert.throws(() => ctx.openDeviceId('job-2', {}), /Ambiguous/);
  ctx.fetch = async () => ({
    ok: true,
    json: async () => ({ ok: true, teamRole: 'client', state: { revision: 3 } })
  });
  await ctx.saveOfflineCopy('other');
  assert.equal(storage.has('mmgr_state_other'), false);
});

test('an identical ID alone cannot overwrite an unrelated local project', () => {
  const { ctx, storage } = fixture([{ id: 'local' }]);
  storage.set('mmgr_state_local', '{"title":"My notes"}');
  assert.throws(() => ctx.openDeviceId('local', { role: 'owner' }), /Unlinked local/);
  assert.equal(JSON.parse(storage.get('mmgr_state_local')).title, 'My notes');
  storage.set('mmgr_cloud_bond_local', JSON.stringify({ cloudProjectId: 'local' }));
  assert.equal(ctx.openDeviceId('local', { role: 'owner' }), 'local');
});
