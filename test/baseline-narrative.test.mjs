import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const ctx = vm.createContext({ document: { addEventListener() {} }, addEventListener() {} });
ctx.window = ctx;
for (const path of ['demo-data.js', 'js/mmgr-utils.js', 'js/mmgr-render.js', 'js/mmgr-digest.js'])
  vm.runInContext(readFileSync(new URL('../' + path, import.meta.url), 'utf8'), ctx);
const describe = s => ctx.MMGR.Render.computeBaselineNarrative(s)?.join(' ');
test('Riverside uses live task name and only compares recorded metrics', () => {
  const text = describe(ctx.MMGR_DEMO_FILLED);
  assert.match(text, /Project Closeout and Handover \(\+91d\)/);
  assert.doesNotMatch(text, /undefined|added since|Completed tasks moved|Planned budget/);
});
test('full snapshots retain scope, completion and signed currency changes', () => {
  const task = { id: 'a', name: 'Foundation', endDate: '2026-01-01', status: 'todo' };
  const s = {
    currency: 'JMD',
    baseline: { tasks: [task], budgetLines: [{ planned: 25 }] },
    tasks: [
      { ...task, name: ' ', endDate: '2026-01-02', status: 'completed' },
      { id: 'b', name: 'Roof', status: 'todo' }
    ],
    budgetLines: [{ planned: 12.5 }]
  };
  const text = describe(s);
  for (const part of ['Foundation (+1d)', '1 task added', '0 to 1', 'decreased by J$12.5'])
    assert.ok(text.includes(part), text);
});
test('unnamed tasks, inherited property IDs and missing baseline', () => {
  assert.equal(describe({}), undefined);
  const s = {
    baseline: { tasks: [{ id: 'constructor', endDate: '2026-03-01' }] },
    tasks: [{ id: 'constructor', endDate: '2026-03-03' }]
  };
  assert.match(describe(s), /Task constructor \(\+2d\)/);
  s.tasks[0].name = 'Renamed';
  assert.match(describe(s), /Renamed \(\+2d\)/);
});
test('digest matches schedule-only evidence', () => {
  const d = ctx.MMGR.Digest.computeDigest(ctx.MMGR_DEMO_FILLED);
  assert.equal(d.added.length, 0);
  assert.equal(d.completed.length, 0);
  assert.equal(d.budget, null);
  assert.equal(Math.max(...d.slipped.map(t => t.days)), 91);
});
test('weekly report distinguishes missing evidence from unchanged balances', () => {
  const d = ctx.MMGR.Digest;
  const text = d.buildDigestText(d.computeDigest(ctx.MMGR_DEMO_FILLED));
  assert.doesNotMatch(
    text,
    /no budget movement|nothing completed|no scope change|no new high-severity/
  );
  const s = {
    currency: 'JMD',
    baseline: { tasks: [], budgetLines: [{ planned: 20, actual: 5 }] },
    tasks: [],
    budgetLines: [{ planned: 30, actual: 5 }]
  };
  assert.match(d.buildDigestText(d.computeDigest(s)), /J\$/);
});
