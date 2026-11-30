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
              kind: 'api',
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
              kind: 'handled',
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
    ok('report carries the kind', r.kind === 'exception', JSON.stringify(r.kind));
    ok('bearer token was NOT sent', JSON.stringify(r).indexOf('abcdefghijklmnop') === -1);
  }

  // 2b. Every new fault class is captured and labelled.
  const before = () => reports.length;
  const kindAfter = async (mark, kind, action) => {
    await page.waitForTimeout(450);
    const hit = reports
      .slice(mark)
      .filter(r => r.kind === kind && (!action || r.action === action));
    return hit.length ? hit[hit.length - 1] : null;
  };

  let mark = before();
  await page.evaluate(() => {
    const img = document.createElement('img');
    img.src = '/definitely-not-here.png';
    img.alt = '';
    document.body.appendChild(img);
  });
  const asset = await kindAfter(mark, 'resource');
  ok('a failed image is captured as a resource fault', !!asset, JSON.stringify(asset && asset.msg));
  ok(
    'the resource fault names the file, not the whole URL',
    !!asset && /definitely-not-here\.png/.test(asset.msg) && !/https?:/.test(asset.msg),
    JSON.stringify(asset && asset.msg)
  );

  mark = before();
  const cspSupported = await page.evaluate(() => {
    try {
      document.dispatchEvent(
        new SecurityPolicyViolationEvent('securitypolicyviolation', {
          violatedDirective: 'script-src',
          blockedURI: location.origin + '/blocked-by-policy.js',
          disposition: 'enforce'
        })
      );
      return true;
    } catch (e) {
      return false;
    }
  });
  ok('the browser can raise a CSP violation event', cspSupported === true);
  const csp = await kindAfter(mark, 'csp');
  ok('a blocked OWN script is captured', !!csp, JSON.stringify(csp && csp.msg));

  // The privacy gate blocks Cloudflare's injected beacon until analytics is
  // accepted. That is the gate working, not a fault, and it must not be logged.
  mark = before();
  await page.evaluate(() => {
    document.dispatchEvent(
      new SecurityPolicyViolationEvent('securitypolicyviolation', {
        violatedDirective: 'script-src-elem',
        blockedURI: 'https://static.cloudflareinsights.com/beacon.min.js',
        disposition: 'enforce'
      })
    );
    document.dispatchEvent(
      new SecurityPolicyViolationEvent('securitypolicyviolation', {
        violatedDirective: 'script-src',
        blockedURI: location.origin + '/report-only-candidate.js',
        disposition: 'report'
      })
    );
  });
  await page.waitForTimeout(450);
  ok(
    'a blocked third party and a report-only violation are NOT reported',
    reports.slice(mark).filter(r => r.kind === 'csp').length === 0,
    JSON.stringify(reports.slice(mark).map(r => r.kind))
  );

  mark = before();
  await page.evaluate(() => console.error('smoke-console-error something broke'));
  const con = await kindAfter(mark, 'console');
  ok('a console.error is captured', !!con, JSON.stringify(con && con.msg));

  mark = before();
  await page.evaluate(() => {
    window.dispatchEvent(
      new ErrorEvent('error', {
        message: 'ResizeObserver loop completed with undelivered notifications.'
      })
    );
  });
  await page.waitForTimeout(400);
  ok(
    'the ResizeObserver noise is NOT reported',
    reports.slice(mark).length === 0,
    'reports=' + reports.slice(mark).length
  );

  mark = before();
  await page.evaluate(async () => {
    const ctrl = new AbortController();
    const p = fetch('/api/abort-probe', { signal: ctrl.signal }).catch(() => {});
    ctrl.abort();
    await p;
  });
  await page.waitForTimeout(450);
  ok(
    'a user abort is NOT reported as a network fault',
    reports.slice(mark).filter(r => r.kind === 'network').length === 0,
    JSON.stringify(reports.slice(mark).map(r => r.kind))
  );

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
  // Everything the fault probes above logged (including the browser's own 404
  // line for the deliberately broken image) belongs to them, so the console
  // gate below starts counting from this navigation.
  const consoleMark = consoleErrors.length;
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
  const kindTag = await page.locator('.el-kind').first().textContent();
  ok('kind tag renders', /API/.test(kindTag || ''), JSON.stringify(kindTag));
  const kindCount = await page.locator('.el-kind').count();
  ok('every row carries a kind tag', kindCount === 2, 'tags=' + kindCount);
  await page.locator('[data-el-close]').first().click();
  await page.waitForTimeout(400);
  ok('close action was posted', closePosts >= 1, 'posts=' + closePosts);

  // 5. No console errors from the relay on the logbook page itself.
  const appConsoleErrors = consoleErrors
    .slice(consoleMark)
    .filter(m => m.indexOf('smoke-console-error') === -1);
  ok(
    'no console errors on the pages',
    appConsoleErrors.length === 0,
    JSON.stringify(appConsoleErrors.slice(0, 3))
  );

  await browser.close();
  console.log(failures ? '\nERROR RELAY FAIL (' + failures + ')' : '\nERROR RELAY PASS');
  process.exit(failures ? 1 : 0);
})().catch(e => {
  console.error('ERROR RELAY CRASH', e && e.message);
  process.exit(1);
});
