#!/usr/bin/env node
// Historical gate name. The landing page now uses the sticky header and a manual tour.
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const BASE = (process.env.QA_BASE || 'http://127.0.0.1:8765').replace(/\/$/, '');
const log = s => process.stdout.write('[dot-rail] ' + s + '\n');
const delay = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok });
  log(
    (ok ? 'PASS' : 'FAIL') +
      '  ' +
      name +
      (ok ? '' : '  <-- ' + JSON.stringify(detail === undefined ? null : detail).slice(0, 500))
  );
};

function resolvePlaywright() {
  try {
    return require('playwright');
  } catch (e) {
    const alt = path.join(ROOT, 'node_modules', 'playwright');
    if (fs.existsSync(alt)) {
      return require(alt);
    }
    throw e;
  }
}

(async () => {
  let srv = null;
  try {
    const h = await fetch(BASE + '/index.html');
    if (!h.ok) {
      throw new Error('not ok');
    }
  } catch (e) {
    log('starting serve.cjs for this run');
    srv = spawn(process.execPath, ['serve.cjs'], { cwd: ROOT, stdio: 'ignore' });
    for (let i = 0; i < 40; i++) {
      await delay(1000);
      try {
        const h = await fetch(BASE + '/index.html');
        if (h.ok) {
          break;
        }
      } catch (err) {
        /* still starting */
      }
    }
  }

  const pw = resolvePlaywright();
  let executablePath;
  try {
    executablePath =
      require(path.join(ROOT, 'tools', 'chrome-launcher.cjs')).chromePath || undefined;
  } catch (e) {
    executablePath = undefined;
  }
  const browser = await pw.chromium.launch({
    headless: true,
    executablePath,
    args: ['--disk-cache-size=0']
  });

  try {
    for (const width of [1280, 1100, 900]) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(String((e && e.message) || e).slice(0, 160)));
      await page.goto(BASE + '/index.html', { waitUntil: 'load', timeout: 60000 });
      await page.mouse.move(50, 400);
      await delay(500);
      check(width + ' no side rail', !(await page.locator('.dot-rail-navigation').count()));
      const header = page.locator('.site-header');
      const style = () =>
        header.evaluate(h => [
          getComputedStyle(h).backgroundColor,
          getComputedStyle(h).backdropFilter,
          h.getBoundingClientRect().top
        ]);
      const rest = await style();
      check(width + ' dark at rest', rest[0] === 'rgb(11, 11, 13)' && rest[1] === 'none', rest);
      await header.hover();
      await delay(500);
      check(width + ' glass on hover', (await style())[1].includes('blur'));
      await page.mouse.move(50, 400);
      await page.evaluate(() => window.scrollTo(0, 950));
      await delay(600);
      const down = await style();
      check(width + ' stays pinned with glass', down[1].includes('blur') && down[2] === 0, down);
      const prev = page.getByRole('button', { name: 'Previous view' });
      const next = page.getByRole('button', { name: 'Next view' });
      await prev.focus();
      await prev.press('Enter');
      const active = () => page.locator('.tour-choices [aria-pressed=true]').innerText();
      check(width + ' wraps backwards', (await active()) === 'AI Assistant');
      await next.focus();
      await next.press('Enter');
      check(width + ' wraps forwards', (await active()) === 'Gantt');
      check(width + ' no runtime errors', errors.length === 0, errors);
      await ctx.close();
    }
  } catch (e) {
    check('harness ran without throwing', false, String((e && e.stack) || e));
  } finally {
    try {
      await browser.close();
    } catch (e) {
      /* closed */
    }
    if (srv) {
      try {
        srv.kill();
      } catch (e) {
        /* gone */
      }
    }
  }

  const failed = results.filter(r => !r.ok);
  log('');
  log(
    (failed.length ? 'FAIL' : 'PASS') +
      ' - ' +
      (results.length - failed.length) +
      '/' +
      results.length +
      ' gates'
  );
  process.exit(failed.length ? 1 : 0);
})();
