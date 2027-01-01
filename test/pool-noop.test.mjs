import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

test('refreshing an unchanged resource pool never marks a cloud snapshot edited', () => {
  const s = { resources: [{ poolItemId: 'r', poolUpdatedAt: '2026-03-01', name: 'A' }] };
  let edits = 0;
  const window = {
    addEventListener() {},
    MMGR: {
      State: {
        getLiveState: () => s,
        updateState(fn) {
          edits++;
          fn(s);
        }
      }
    }
  };
  vm.runInNewContext(readFileSync('js/mmgr-pool.js', 'utf8'), { window });
  const merge = window.MMGR.Pool.mergeIntoState;
  merge([], {});
  merge([{ id: 'r', updatedAt: '2026-03-01', name: 'A' }], { r: true });
  assert.equal(edits, 0);
  merge([{ id: 'r', updatedAt: '2026-03-02', name: 'B' }], { r: true });
  assert.equal(edits, 1);
  assert.equal(s.resources[0].name, 'B');
});
