import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

test('matrix filtering keeps risk edits, issue actions and deletion on their original records', () => {
  const risks = ['Low', 'High', 'Medium', 'High'].map((probability, i) => ({
    id: 'R' + i,
    probability,
    impact: 'High',
    description: 'Risk ' + i
  }));
  const elements = { 'risk-body': {}, 'risk-matrix': {} };
  const MMGR = {
    State: { getState: () => ({ risks }) },
    Utils: { $: id => elements[id], escapeHtml: String }
  };
  const source = fs.readFileSync(new URL('../js/render/risks.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, { window: { MMGR }, document: {} });
  MMGR.Render = MMGR.RenderRisks;
  MMGR.Render.riskMatrixCell('High', 'High');
  const rows = elements['risk-body'].innerHTML.match(/<tr[\s\S]*?<\/tr>/g);
  assert.equal(rows.length, 2);
  for (const [position, original] of [1, 3].entries()) {
    const row = rows[position];
    assert.ok(row.includes('Risk ' + original));
    for (const action of ['updField', 'toggleRiskIssue', 'delRisk']) {
      assert.ok(row.includes('data-action="' + action + '"'));
    }
    const indices = [...row.matchAll(/data-idx="(\d+)"/g)].map(m => Number(m[1]));
    assert.ok(indices.length >= 8);
    assert.deepEqual([...new Set(indices)], [original]);
  }
  MMGR.Render.clearRiskFilter();
  assert.equal(elements['risk-body'].innerHTML.match(/<tr/g).length, 4);
});
