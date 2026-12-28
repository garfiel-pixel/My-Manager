#!/usr/bin/env node
// The rotating globe was retired. The product tour must stay on the user's
// selected screen across motion preferences and Performance Mode changes.
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const BASE = (process.env.QA_BASE || 'http://127.0.0.1:8765').replace(/\/$/, '');
const log = s => process.stdout.write('[tour-motion] ' + s + '\n');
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
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String((e && e.message) || e).slice(0, 160)));
    await page.goto(BASE + '/index.html', { waitUntil: 'load', timeout: 60000 });
    const consent = page.getByText('Necessary only', { exact: true }).first();
    if (await consent.isVisible()) {
      await consent.click();
    }
    const board = page.locator('.tour-choices button').nth(1);
    await board.click();
    await delay(400);
    const selected = p =>
      p
        .locator('.tour-views')
        .evaluate(
          el =>
            Math.abs(el.scrollLeft - el.clientWidth) < 2 &&
            el.querySelectorAll('img')[1].currentSrc.includes('workspace-kan')
        );
    check('the board is visible after selection', await selected(page));
    const ctl = await page.evaluate(() => {
      const b = document.querySelector('.hg-controls .hg-play');
      const sw = document.querySelector('input[data-action="tglPerfMode"]');
      return {
        widgetControl: !!b,
        switchExists: !!sw,
        switchText: sw && sw.parentNode ? sw.parentNode.textContent.trim() : null,
        switchAria: sw ? sw.getAttribute('aria-label') : null,
        switchVisible: sw ? !!(sw.offsetWidth || sw.offsetHeight) : false
      };
    });
    check(
      'LAND-2 no per-widget Pause came back (the page-wide switch is the mechanism)',
      ctl.widgetControl === false && ctl.switchExists === true && ctl.switchVisible === true,
      ctl
    );
    check(
      'LAND-2 the mechanism is labelled in plain words',
      /pause animations/i.test(ctl.switchText || '') &&
        /pause animations/i.test(ctl.switchAria || ''),
      ctl
    );

    if (ctl.switchExists) {
      await page.click('.ft-perf-box');
      await delay(200);
      check(
        'Performance Mode pauses motion without resetting selection',
        (await page.locator('html').getAttribute('data-perf')) === 'on' && (await selected(page))
      );
      await page.click('.ft-perf-box');
      await delay(300);
      check(
        'restoring motion keeps the board selected',
        (await page.locator('html').getAttribute('data-perf')) !== 'on' && (await selected(page))
      );
    }
    check('no page errors', errors.length === 0, errors);
    await ctx.close();
    const phone = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: 'reduce',
      hasTouch: true
    });
    const mobile = await phone.newPage();
    const faults = [];
    mobile.on('pageerror', e => faults.push(e.message));
    await mobile.goto(BASE + '/index.html', { waitUntil: 'load', timeout: 60000 });
    const cookie = mobile.getByText('Necessary only', { exact: true }).first();
    if (await cookie.isVisible()) {
      await cookie.tap();
    }
    const views = mobile.locator('.tour-views');
    await views.scrollIntoViewIfNeeded();
    await views.evaluate(el => el.scrollTo({ left: el.clientWidth, behavior: 'instant' }));
    await delay(500);
    check(
      'manual scrolling updates selection',
      (await selected(mobile)) &&
        (await mobile.locator('.tour-choices button').nth(1).getAttribute('aria-pressed')) ===
          'true'
    );
    await delay(2000);
    check(
      'reduced motion keeps the selection with no auto rotation',
      (await selected(mobile)) &&
        (await mobile
          .locator('.dashboard-preview img')
          .evaluate(img => getComputedStyle(img).animationName === 'none'))
    );
    check('no phone errors', faults.length === 0, faults);
    await phone.close();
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
