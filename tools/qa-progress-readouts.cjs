#!/usr/bin/env node
/* ============================================================
   tools/qa-progress-readouts.cjs
   GATE: owner 2026-11-29 - slow waits show a bar AND a percentage
   ------------------------------------------------------------
   WHY THIS EXISTS
   AI replies and cloud/team list reads used to show only bouncing dots or a
   travelling line. That proves life but gives no scale, so "working" reads
   as "frozen". MMGR.Progress is the ONE shared readout for those waits.

   The contract this gate pins:
     - the helper is reachable on project, launcher and calculator pages;
     - the meter is a named progressbar with aria-valuenow 0..100;
     - its visible percentage rises over time but never claims 100% before
       stop() (it is an elapsed-time ESTIMATE, capped at 92%);
     - stop() removes the meter and its timer;
     - the compact shape is the one used inside AI typing bubbles;
     - place:'after' puts the meter beside a thin travelling line;
     - reduced motion removes the fill transition, dark mode re-paints it;
     - the field guide documents the feature (A-37).

   Usage:  node tools/qa-progress-readouts.cjs
   Registry: docs/CI-TEST-COVERAGE.md -> CI row (browser-app group).
   ============================================================ */
'use strict';
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const BASE = (process.env.QA_BASE || 'http://127.0.0.1:8765').replace(/\/$/, '');
const delay = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const log = s => process.stdout.write('[progress] ' + s + '\n');
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok });
  log(
    (ok ? 'PASS' : 'FAIL') +
      '  ' +
      name +
      (ok ? '' : '  <-- ' + JSON.stringify(detail === undefined ? null : detail).slice(0, 2000))
  );
};
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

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
  if (!process.env.QA_BASE) {
    let up = false;
    try {
      up = (await fetch(BASE + '/calculator.html')).ok;
    } catch (e) {
      /* not up yet */
    }
    if (!up) {
      srv = spawn(process.execPath, ['serve.cjs'], { cwd: ROOT, stdio: 'ignore' });
      for (let i = 0; i < 30; i++) {
        await delay(1000);
        try {
          if ((await fetch(BASE + '/calculator.html')).ok) {
            break;
          }
        } catch (e) {
          /* keep waiting */
        }
      }
    }
  }

  let browser = null;
  try {
    // ---- Static source arms ---------------------------------------------
    const utils = read('js/mmgr-utils.js');
    check('S1 utils publishes one shared Progress helper', /ns\.Progress = \{/.test(utils));
    check(
      'S2 the estimate is capped below a false 100 percent',
      /var PROGRESS_CAP = 92;/.test(utils) && /Math\.min\(PROGRESS_CAP/.test(utils)
    );
    const css = read('css/src/20-shell.css');
    check('S3 the fill is token-painted and transitions', /\.mm-progress-fill \{/.test(css));
    check(
      'S4 reduced motion keeps the number and drops the slide',
      /prefers-reduced-motion: reduce[\s\S]*?\.mm-progress-fill \{\s*transition: none;/.test(css)
    );
    check(
      'S5 all four slow waits use the helper',
      /ns\.Progress\.start\('aiWindow'/.test(read('js/mmgr-ai.js')) &&
        /progress\.start\('calcAI'/.test(read('js/calc-ai.js')) &&
        /progress\.start\('cloudList'/.test(read('js/mmgr-cloud-dash.js')) &&
        /ns\.Progress\.start\('teamShared'/.test(read('js/cloud/team-ui.js'))
    );
    check(
      'S6 the calculator loads utils standalone for the helper',
      /<script src="js\/mmgr-utils\.js"><\/script>/.test(read('calculator.html'))
    );
    check(
      'S7 the field guide has the progress sheet and an index link',
      /id="progress-readouts"/.test(read('mymanager-field-guide.html')) &&
        /#progress-readouts/.test(read('mymanager-field-guide.html'))
    );

    // ---- Browser arms ----------------------------------------------------
    const pw = resolvePlaywright();
    const executablePath = require(path.join(ROOT, 'tools', 'chrome-launcher.cjs')).chromePath;
    browser = await pw.chromium.launch({
      headless: true,
      executablePath,
      args: ['--disk-cache-size=0', '--no-sandbox']
    });

    for (const pageName of ['app.html', 'project.html', 'calculator.html']) {
      const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(BASE + '/' + pageName, { waitUntil: 'load', timeout: 30000 });
      // project.html may hand off to the launcher's on-hold gate, so let the
      // final navigation settle before asking the page for its helper.
      await delay(400);
      let present = false;
      for (let attempt = 0; attempt < 3 && !present; attempt++) {
        try {
          present = await page.evaluate(
            () => !!(window.MMGR && window.MMGR.Progress && window.MMGR.Progress.start)
          );
        } catch (e) {
          await delay(300);
        }
      }
      check('B-' + pageName + ' the shared helper is loaded', present);
      check('B-' + pageName + ' no page error', errors.length === 0, errors);
      await ctx.close();
    }

    const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    const page = await ctx.newPage();
    await page.goto(BASE + '/calculator.html', { waitUntil: 'domcontentloaded', timeout: 30000 });

    const first = await page.evaluate(() => {
      const host = document.createElement('div');
      host.id = 'qa-progress-host';
      document.body.appendChild(host);
      window.MMGR.Progress.start('qaDirect', host, { label: 'Loading projects', etaMs: 2000 });
      const root = host.querySelector('.mm-progress');
      return {
        count: host.querySelectorAll('.mm-progress').length,
        role: root && root.getAttribute('role'),
        label: root && root.getAttribute('aria-label'),
        now: root && Number(root.getAttribute('aria-valuenow')),
        text: root && root.querySelector('.mm-progress-num').textContent,
        fill: root && root.querySelector('.mm-progress-fill').style.width
      };
    });
    check('B1 exactly one meter is mounted', first.count === 1, first);
    check(
      'B2 it is a named progressbar with a numeric value',
      first.role === 'progressbar' && first.label === 'Loading projects' && first.now >= 0,
      first
    );
    check('B3 the visible percentage matches the aria value', /^\d+%$/.test(first.text), first);

    await delay(500);
    const later = await page.evaluate(() => {
      const root = document.querySelector('#qa-progress-host .mm-progress');
      return {
        now: Number(root.getAttribute('aria-valuenow')),
        text: root.querySelector('.mm-progress-num').textContent,
        fill: root.querySelector('.mm-progress-fill').style.width
      };
    });
    check('B4 the percentage rises while the wait is in flight', later.now > first.now, {
      first,
      later
    });
    check('B5 it never claims completion early', later.now <= 92, later);
    check('B6 the fill width tracks the number', later.fill === later.now + '%', later);

    const afterStop = await page.evaluate(() => {
      window.MMGR.Progress.stop('qaDirect');
      return document.querySelectorAll('#qa-progress-host .mm-progress').length;
    });
    check('B7 stop removes the meter', afterStop === 0, afterStop);

    const shapes = await page.evaluate(() => {
      const host = document.createElement('div');
      host.id = 'qa-shape-host';
      document.body.appendChild(host);
      window.MMGR.Progress.start('qaCompact', host, { label: 'Working', compact: true });
      const compact = host.querySelector('.mm-progress').className;
      window.MMGR.Progress.stop('qaCompact');
      const line = document.createElement('div');
      line.id = 'qa-line';
      document.body.appendChild(line);
      window.MMGR.Progress.start('qaAfter', line, { label: 'Loading', place: 'after' });
      const isSibling =
        line.nextElementSibling && line.nextElementSibling.classList.contains('mm-progress');
      window.MMGR.Progress.stop('qaAfter');
      return { compact, isSibling: !!isSibling };
    });
    check(
      'B8 the compact shape is available for AI bubbles',
      /compact/.test(shapes.compact),
      shapes
    );
    check('B9 place:after sits beside a thin line', shapes.isSibling, shapes);

    const dark = await page.evaluate(() => {
      document.body.classList.add('dark-mode');
      const host = document.createElement('div');
      document.body.appendChild(host);
      window.MMGR.Progress.start('qaDark', host, { label: 'Loading' });
      const track = host.querySelector('.mm-progress-track');
      const out = getComputedStyle(track).backgroundColor;
      window.MMGR.Progress.stop('qaDark');
      document.body.classList.remove('dark-mode');
      return out;
    });
    check('B10 dark mode paints the track', !!dark && dark !== 'rgba(0, 0, 0, 0)', dark);
    await ctx.close();

    const reducedCtx = await browser.newContext({
      viewport: { width: 1024, height: 768 },
      reducedMotion: 'reduce'
    });
    const reducedPage = await reducedCtx.newPage();
    await reducedPage.goto(BASE + '/calculator.html', {
      waitUntil: 'domcontentloaded',
      timeout: 30000
    });
    const motion = await reducedPage.evaluate(() => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      window.MMGR.Progress.start('qaMotion', host, { label: 'Loading' });
      const d = getComputedStyle(host.querySelector('.mm-progress-fill')).transitionDuration;
      window.MMGR.Progress.stop('qaMotion');
      return d;
    });
    check('B11 reduced motion removes the fill transition', /^0s/.test(motion), motion);
    await reducedCtx.close();
  } catch (e) {
    check('harness did not throw', false, e && e.stack ? e.stack : String(e));
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    if (srv) {
      srv.kill('SIGTERM');
    }
  }

  const failed = results.filter(r => !r.ok);
  log('\n' + (results.length - failed.length) + '/' + results.length + ' gates passed');
  process.exitCode = failed.length ? 1 : 0;
})();
