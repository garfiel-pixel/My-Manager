#!/usr/bin/env node
/* ============================================================
   ERROR RELAY - browser proof (owner 2026-11-30, EXTENDED)
   ------------------------------------------------------------
   The static gate proves the relay TAG is on every page; the unit test
   proves the SERVER handlers. This harness proves the browser half against
   a running serve.cjs on :8765 (extended-qa.yml starts it first):

     - the relay installs and exposes MMGR.reportError/reportSuccess;
     - a window error is captured with page + device and NO bearer token;
     - a deliberate reportError + reportSuccess round-trips a resolve;
     - /errors renders mocked rows, counts and page attribution;
     - the Close button posts to /api/errors/close;
     - the pages log zero console errors.

   The API calls are intercepted, so no backend or D1 is needed. This is a
   T4 harness: it needs a browser and the static server, not wrangler.
   ============================================================ */
'use strict';

const path = require('path');

const BASE = process.env.MMGR_QA_BASE || 'http://127.0.0.1:8765';
let failures = 0;
function ok(name, cond, extra) {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name + (extra ? '  ' + extra : ''));
  if (!cond) {
    failures++;
  }
}

function launchOptions() {
  try {
    const launcher = require(path.join(__dirname, 'chrome-launcher.cjs'));
    const fs = require('fs');
    if (launcher.chromePath && fs.existsSync(launcher.chromePath)) {
      return { executablePath: launcher.chromePath, args: ['--no-sandbox'] };
    }
  } catch (e) {
    /* fall through to Playwright's own Chromium */
  }
  return { args: ['--no-sandbox'] };
}

(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch(launchOptions());
  const context = await browser.newContext();
  const page = await context.newPage();

  const consoleErrors = [];
  page.on('console', m => {
    if (m.type() === 'error') {
      consoleErrors.push(m.text());
    }
  });
  page.on('pageerror', e => consoleErrors.push('pageerror: ' + e.message));

  const reports = [];
  const resolves = [];
  let closePosts = 0;
  await page.route('**/api/errors/**', async route => {
    const req = route.request();
    const url = req.url();
    const body = () => {
      try {
        return JSON.parse(req.postData() || '{}');
      } catch (e) {
        return {};
      }
    };
    if (url.indexOf('/api/errors/report') > -1) {
      reports.push(body());
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
    }
    if (url.indexOf('/api/errors/resolve') > -1) {
      resolves.push(body());
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"ok":true,"closed":1}'
      });
    }
    if (url.indexOf('/api/errors/close') > -1) {
      closePosts++;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{"ok":true,"changed":1}'
      });
    }
    if (url.indexOf('/api/errors/list') > -1) {
      const now = new Date().toISOString();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          counts: { open: 2, closed: 1 },
          rows: [
            {
              id: 'id-open-1',
              ts: now,
              last_seen: now,
              page: '/calculator.html',
              action: 'POST /api/calc',
              msg: 'blockwall failed',
              occurrences: 3,
              status: 'open',
              closed_ts: null,
              closed_by: null,
              version: 'web-2026-11-30'
            },
            {
              id: 'id-closed-1',
              ts: now,
              last_seen: now,
              page: '/app.html',
              action: 'load',
              msg: 'old fault',
              occurrences: 1,
              status: 'closed',
              closed_ts: now,
              closed_by: 'auto',
              version: 'web-2026-11-30'
            }
          ]
        })
      });
    }
    return route.continue();
  });

  // 1. Relay installs and exposes the API.
  await page.goto(BASE + '/index.html', { waitUntil: 'domcontentloaded' });
  const relayApi = await page.evaluate(() => ({
    installed: window.__mmgrErrorRelay === true,
    reportError: typeof window.MMGR && typeof window.MMGR.reportError,
    reportSuccess: typeof window.MMGR && typeof window.MMGR.reportSuccess
  }));
  ok('relay installed on index.html', relayApi.installed === true);
  ok('MMGR.reportError exists', relayApi.reportError === 'function');
  ok('MMGR.reportSuccess exists', relayApi.reportSuccess === 'function');

  // 2. A window error is captured, attributed, and scrubbed.
  await page.evaluate(() => {
    window.dispatchEvent(
      new ErrorEvent('error', { message: 'smoke-test-error Bearer abcdefghijklmnop' })
    );
  });
  await page.waitForTimeout(400);
  ok('a window error produced a report', reports.length >= 1, 'reports=' + reports.length);
  if (reports.length) {
    const r = reports[reports.length - 1];
    ok('report carries the page path', r.page === '/index.html', JSON.stringify(r.page));
    ok('report carries a device token', !!r.device);
    ok('report carries the action', r.action === 'global', JSON.stringify(r.action));
    ok('bearer token was NOT sent', JSON.stringify(r).indexOf('abcdefghijklmnop') === -1);
  }

  // 3. Deliberate failure then success round-trips a resolve.
  await page.evaluate(() => window.MMGR.reportError('deliberate failure', 'save'));
  await page.waitForTimeout(200);
  const beforeResolve = resolves.length;
  await page.evaluate(() => window.MMGR.reportSuccess('save'));
  await page.waitForTimeout(300);
  ok(
    'reportSuccess sends a resolve after a matching failure',
    resolves.length > beforeResolve && resolves[resolves.length - 1].action === 'save'
  );

  // 4. The private page renders rows and drives Close.
  await page.goto(BASE + '/errors.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  const heading = await page.textContent('h1');
  ok('errors page heading renders', /Error logbook/.test(heading || ''));
  const rowCount = await page.locator('.el-row').count();
  ok('errors page renders the mocked rows', rowCount === 2, 'rows=' + rowCount);
  const countText = await page.textContent('#el-count');
  ok('counts are shown', /2 open, 1 closed/.test(countText || ''), JSON.stringify(countText));
  const badge = await page.locator('.el-badge').first().textContent();
  ok('status badge renders', /open/i.test(badge || ''));
  const pageTag = await page.locator('.el-page').first().textContent();
  ok('page attribution renders', pageTag === '/calculator.html', JSON.stringify(pageTag));
  await page.locator('[data-el-close]').first().click();
  await page.waitForTimeout(400);
  ok('close action was posted', closePosts >= 1, 'posts=' + closePosts);

  // 5. No console errors from the relay on either page.
  ok(
    'no console errors on the pages',
    consoleErrors.length === 0,
    JSON.stringify(consoleErrors.slice(0, 3))
  );

  await browser.close();
  console.log(failures ? '\nERROR RELAY FAIL (' + failures + ')' : '\nERROR RELAY PASS');
  process.exit(failures ? 1 : 0);
})().catch(e => {
  console.error('ERROR RELAY CRASH', e && e.message);
  process.exit(1);
});
