import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../js/mmgr-cloud.js', import.meta.url), 'utf8');
const combine = vm.runInNewContext(
  src.slice(src.indexOf('function orderedTasks('), src.indexOf('function rebaseTaskChanges(')) +
    '\ncombineTasks'
);
const base = Array.from({ length: 14 }, (_, i) => ({ id: 't' + i, done: i < 7 }));
const cloud = base.map(t => ({ ...t, done: true }));
test('preserve concurrent additions, approved completions and deliberate reopenings', () => {
  const extra = { id: 'new' };
  const local = structuredClone(base);
  assert.deepEqual(combine(base, local.concat(extra), cloud), cloud.concat(extra));
  local[0].done = false;
  assert.equal(combine(base, local, cloud)[0].done, false);
  assert.equal(combine(base, local, cloud)[13].done, true);
});
test('ambiguous task changes require review', () => {
  const changed = structuredClone(base);
  changed[9].name = 'edited';
  for (const local of [
    changed,
    base.slice(1),
    base.slice().reverse(),
    base.concat(base[0]),
    base.concat({ id: 'shared' })
  ]) {
    assert.equal(combine(base, local, cloud.concat({ id: 'shared' })), null);
  }
});
