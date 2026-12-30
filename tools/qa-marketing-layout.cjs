#!/usr/bin/env node
// tools/qa-marketing-layout.cjs
// Regression gate for the marketing pages' CANVAS and the homepage DOT RAIL.
// Owner rules 2026-10-07:
//   R1  Every marketing page is FULL-BLEED: <main> and every band inside it
//       (.hero .page-hero .photo-band .section .section-alt) is exactly as wide
//       as the window, starting at x=0. No cream gutters, no cropped hero.
//   R2  Text never touches a band's edge: the first heading keeps a real inset.
//   R3/R4 No side navigation or reserved gutter.
//   R5  The field guide (its own design system) never scrolls sideways.
//
// Why this exists: qa-spy-nav.cjs only measured phones for the 96px gutter and
// never measured the desktop canvas, so <main> sat at x=96..1296 on a 1534px
// window for days while every gate stayed green. This gate measures the thing
// the owner SEES: left/right edges of the bands, at real desktop sizes.
//
// Runs against serve.cjs (QA_BASE, default http://127.0.0.1:8765).
// Optional: PW_CHROMIUM=/path/to/chrome for sandboxes with a pinned browser.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.env.QA_BASE || 'http://127.0.0.1:8765';
const ROOT = path.join(__dirname, '..');

const DESKTOPS = [
  [1200, 800],
  [1280, 800],
  [1366, 768],
  [1534, 697], // the owner's screen: 1917px at 125% display scaling
  [1920, 1080],
  [2560, 1300]
];
const PHONE = [390, 844];
const MID = [1024, 768]; // rail must be hidden here

const pages = fs
  .readdirSync(ROOT)
  .filter(f => f.endsWith('.html'))
  .filter(f => {
    const t = fs.readFileSync(path.join(ROOT, f), 'utf8');
    return t.includes('class="site-header"') && t.includes('marketing.min.css');
  })
  .sort();

let fails = 0;
function check(ok, label, extra) {
  if (!ok) {
    fails++;
  }
  console.log((ok ? 'PASS  ' : 'FAIL  ') + label + (extra ? '  [' + extra + ']' : ''));
}

const MEASURE = () => {
  const vw = document.documentElement.clientWidth;
  const rect = e => {
    const b = e.getBoundingClientRect();
    return { x: Math.round(b.left), r: Math.round(b.right), w: Math.round(b.width) };
  };
  const main = document.querySelector('main');
  const bands = main
    ? [...main.children]
        .filter(e => e.matches('.hero,.page-hero,.photo-band,.section,.section-alt'))
        .map(e => ({ c: e.className.split(' ')[0] + (e.id ? '#' + e.id : ''), ...rect(e) }))
    : [];
  const h1 = document.querySelector('main h1');
  return {
    vw,
    scrollW: document.documentElement.scrollWidth,
    main: main ? rect(main) : null,
    bands,
    h1x: h1 ? Math.round(h1.getBoundingClientRect().left) : null
  };
};

(async () => {
  const browser = await chromium.launch(
    process.env.PW_CHROMIUM
      ? { executablePath: process.env.PW_CHROMIUM, args: ['--no-sandbox'] }
      : {}
  );
  console.log('pages under test: ' + pages.join(', ') + '\n');

  // ---- R1 + R2: full-bleed canvas, every page, every size --------------------
  for (const [w, h] of [...DESKTOPS, MID, PHONE]) {
    const page = await (await browser.newContext({ viewport: { width: w, height: h } })).newPage();
    for (const f of pages) {
      await page.goto(BASE + '/' + f, { waitUntil: 'load' });
      await page.waitForTimeout(250);
      const m = await page.evaluate(MEASURE);
      const tag = f + ' @' + w;
      check(
        m.scrollW <= m.vw + 1,
        tag + ' has no sideways scroll',
        'scrollW ' + m.scrollW + ' vs ' + m.vw
      );
      check(
        !!m.main && m.main.x === 0 && Math.abs(m.main.w - m.vw) <= 1,
        tag + ' <main> spans the whole window',
        m.main ? 'x=' + m.main.x + ' w=' + m.main.w + ' vw=' + m.vw : 'no <main>'
      );
      const bad = m.bands.filter(b => b.x !== 0 || Math.abs(b.w - m.vw) > 1);
      check(
        m.bands.length > 0 && bad.length === 0,
        tag + ' every band is edge to edge',
        bad.length
          ? bad.map(b => b.c + ' x=' + b.x + ' w=' + b.w).join('; ')
          : m.bands.length + ' bands'
      );
      check(
        m.h1x !== null && m.h1x >= (w <= 480 ? 14 : 24),
        tag + ' heading is inset from the edge',
        'h1 x=' + m.h1x
      );
    }
    await page.context().close();
  }

  for (const [width, height] of [...DESKTOPS, MID]) {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.goto(BASE + '/index.html');
    check(!(await page.locator('.dot-rail-navigation').count()), 'rail removed at ' + width);
    const rect = await page.locator('.dashboard-preview').boundingBox();
    check(Math.abs(width - rect.width - 2 * rect.x) < 3, 'dashboard centered at ' + width);
    await page.context().close();
  }
  // ---- R5: the guide is its own design system; it must just not break -------
  console.log('');
  for (const [w, h] of [
    [1534, 697],
    [390, 844]
  ]) {
    const page = await (await browser.newContext({ viewport: { width: w, height: h } })).newPage();
    await page.goto(BASE + '/mymanager-field-guide.html', { waitUntil: 'load' });
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => ({
      s: document.documentElement.scrollWidth,
      v: document.documentElement.clientWidth
    }));
    check(m.s <= m.v + 1, 'field guide @' + w + ' has no sideways scroll', m.s + ' vs ' + m.v);
    await page.context().close();
  }

  await browser.close();
  console.log('\n' + (fails === 0 ? 'MARKETING LAYOUT PASS' : fails + ' CHECK(S) FAILED'));
  process.exit(fails === 0 ? 0 : 1);
})().catch(e => {
  console.error(e);
  process.exit(2);
});
