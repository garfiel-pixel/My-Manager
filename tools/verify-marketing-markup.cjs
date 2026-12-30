#!/usr/bin/env node
/* ============================================================
   tools/verify-marketing-markup.cjs — static rail + canvas guard.

   WHY THIS EXISTS (2026-10-07). The marketing page had two classes of defect
   that the existing gates could not catch:

     1. The marketing CANVAS was cropped: <main> carried max-width:1200px AND
        margin-left:96px, so every band (.hero, .section, ...) was clipped to
        a 1200px box on a 1534px window. The footer sat outside <main> and was
        full-width, so the page looked broken. The only harness measuring the
        96px gutter did so on PHONES only.
     2. The DOT RAIL had invisible big dots (inline <span>), invalid nested
        <li> markup, and a highlight that lit every subsection at once instead
        of following the reader.

   This gate checks the full-width canvas, manual product tour and absence of the old dot rail.
   ============================================================ */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const HTML = path.join(ROOT, 'index.html');
const CSS = path.join(ROOT, 'css', 'marketing.css');
const JS = path.join(ROOT, 'js', 'marketing.js');

let fails = 0;
function ok(label, cond, extra) {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + label + (extra ? '  [' + extra + ']' : ''));
  if (!cond) {
    fails++;
  }
}

const html = fs.readFileSync(HTML, 'utf8');
const css = fs.readFileSync(CSS, 'utf8');
ok(
  'the page has no side rail',
  !html.includes('dot-rail-navigation') && !css.includes('.dot-rail-navigation')
);
ok(
  'all five product views have selectors',
  (html.match(/<button type="button" aria-pressed=/g) || []).length === 5
);
ok('the tour has two direction controls', (html.match(/data-step="[-]?1"/g) || []).length === 2);

/* ---- 3. canvas: <main> must be full-bleed ------------------------------ */
// FAIL if any rule whose selector is exactly `main` declares margin-left,
// margin-right, max-width (other than none) or width (other than 100%).
const mainRule = /(^|\n)\s*main\s*\{([^}]*)\}/gm;
let m;
while ((m = mainRule.exec(css)) !== null) {
  const body = m[2];
  if (/margin-left\s*:/.test(body)) {
    ok('main has no margin-left', false, 'margin-left declared');
  } else {
    ok('main has no margin-left', true);
  }
  if (/margin-right\s*:/.test(body)) {
    ok('main has no margin-right', false, 'margin-right declared');
  } else {
    ok('main has no margin-right', true);
  }
  // max-width must be 'none' (or absent); width must be '100%'
  const hasMaxWidth = /max-width\s*:\s*none\s*[;\n]/.test(body);
  const hasWidth100 = /width\s*:\s*100%\s*[;\n]/.test(body);
  ok(
    'main max-width is none',
    hasMaxWidth,
    'max-width=' + (body.match(/max-width\s*:\s*[^;\n]*/)?.[0] || 'absent')
  );
  ok(
    'main width is 100%',
    hasWidth100,
    'width=' + (body.match(/width\s*:\s*[^;\n]*/)?.[0] || 'absent')
  );
  if (!hasMaxWidth && /max-width\s*:/i.test(body)) {
    ok('main max-width is none', false, 'max-width declared (not none)');
  }
  if (!hasWidth100 && /width\s*:/i.test(body)) {
    ok('main width is 100%', false, 'width declared (not 100%)');
  }
}

/* The manual tour supports previous and next alongside direct selection. */
const js = fs.readFileSync(JS, 'utf8');
ok('the tour supports both directions', js.includes('arrow.dataset.step'));

/* ---- 5. No marketing sign-in (owner 2026-10-09) ------------------------- */
// Sign-in is offered ONLY on the app page; clicking Sign in there opens the
// polished standalone /signin page. Every marketing header trigger was removed
// in that wave, so no marketing page may carry one, and the app page must route
// to /signin instead of opening the retired in-page sheet.
const MARKETING_PAGES = [
  'index.html',
  'features.html',
  'about.html',
  'contact.html',
  'pricing.html',
  'privacy.html',
  'terms.html',
  'refund.html',
  'reviews.html',
  'mymanager-field-guide.html'
];
for (const page of MARKETING_PAGES) {
  const src = fs.readFileSync(path.join(ROOT, page), 'utf8');
  // Match the MARKUP, not the class string - a stylesheet may legitimately
  // name the class without exposing a working sign-in control.
  ok(page + ': offers no sign-in trigger', !/<button[^>]*signin-trigger/.test(src));
}
const appHtml = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8');
ok('app.html: Sign in leaves for the standalone /signin page', /signin\.html\?next=/.test(appHtml));

console.log('\n' + (fails === 0 ? 'MARKETING MARKUP PASS' : fails + ' CHECK(S) FAILED'));
process.exit(fails === 0 ? 0 : 1);
