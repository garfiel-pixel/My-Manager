// Landing roles keep their labels and provide short, text-only explanations.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const script = readFileSync(join(ROOT, 'js', 'marketing.js'), 'utf8');
const css = readFileSync(join(ROOT, 'css', 'marketing.css'), 'utf8');

function roleBlock(role) {
  const start = html.indexOf('data-role="' + role + '"');
  assert.notEqual(start, -1, role + ' card exists');
  const next = html.indexOf('data-role="', start + 12);
  return html.slice(start, next === -1 ? html.indexOf('</section>', start) : next);
}

for (const role of ['gc', 'pm', 'super', 'sub']) {
  test(role + ' has one permanent title and one concise explanation', () => {
    const block = roleBlock(role);
    assert.equal((block.match(/<b>/g) || []).length, 1);
    assert.ok(block.includes('aria-controls="role-' + role + '-detail"'));
    assert.ok(block.includes('id="role-' + role + '-detail"'));
    assert.match(block, /<p class="role-desc">[^<]{30,90}<\/p>/);
    assert.doesNotMatch(block, /role-name|role-fig|role-svg|canvas/);
  });
}
test('the landing page never loads the old model bundle', () => {
  assert.doesNotMatch(html + script, /marketing-roles[.]/);
});
test('opening the explanation leaves its title in place', () => {
  assert.doesNotMatch(css, /[.]role-card[.]is-open[^{}]*[.]role-btn[^{}]*[{][^}]*display:\s*none/);
});
