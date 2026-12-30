#!/usr/bin/env node
/* ============================================================
   tools/verify-live-release.cjs
   GATE: post-deploy - the live origin serves THIS checkout's release
   ------------------------------------------------------------
   WHY THIS EXISTS (post-release refinement cycle, 2026-12-29)
   A merge to `main` does not publish anything: this repo has no automatic
   Cloudflare Workers Build, the real deploy is the manual `npm run deploy`
   (tools/deploy.cjs). The post-deploy SEO smoke (verify-live-seo.cjs) checks
   the SEO files only, so it stayed GREEN while production was still serving
   the previous application (older service worker, older bundles). A green
   merge, a green CI run and a green SEO smoke therefore do NOT prove the new
   release is live.

   This harness compares release-specific identity between the local checkout
   and the live origin:
     1. the service-worker cache version (`mmgr-shell-vNNN` in sw.js);
     2. the exact bytes of the built bundles, stylesheets and the five main
        HTML shells (index, app, project, calculator, admin) - each served
        through its public route with a cache-busting query;
     3. /api/health answers `{ ok: true, app: 'my-manager' }`.
   Any difference means the deploy has not landed (or was never run), even if
   every other gate is green. Line endings are normalised to LF first, like
   verify-live-seo.cjs, so a Windows checkout compares equal to the served
   bytes.

   Env / args
     node tools/verify-live-release.cjs [origin]   # default: production
     MMGR_LIVE_ORIGIN          origin override
     MMGR_RELEASE_TIMEOUT_MS   total poll budget (default 0 = one pass)
     MMGR_RELEASE_INTERVAL_MS  poll interval (default 10000)

   Registry: docs/CI-TEST-COVERAGE.md -> POST-DEPLOY row.
   ============================================================ */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_ORIGIN = 'https://mymanagerworkspace.com';
const ORIGIN = (process.argv[2] || process.env.MMGR_LIVE_ORIGIN || DEFAULT_ORIGIN).replace(
  /\/+$/,
  ''
);
const TIMEOUT_MS = Number(process.env.MMGR_RELEASE_TIMEOUT_MS) || 0;
const INTERVAL_MS = Number(process.env.MMGR_RELEASE_INTERVAL_MS) || 10000;

// local file -> live path. HTML shells are fetched through their public route
// (the Worker rewrites /app.html -> /app etc.).
const ASSETS = [
  ['index.html', '/'],
  ['app.html', '/app'],
  ['project.html', '/project'],
  ['calculator.html', '/calculator'],
  ['admin.html', '/admin'],
  ['dist/bundle.js', '/dist/bundle.js'],
  ['dist/app-bundle.js', '/dist/app-bundle.js'],
  ['dist/admin-bundle.js', '/dist/admin-bundle.js'],
  ['dist/marketing-bundle.js', '/dist/marketing-bundle.js'],
  ['dist/marketing-globe.js', '/dist/marketing-globe.js'],
  ['dist/marketing-roles.js', '/dist/marketing-roles.js'],
  ['dist/marketing-ai.js', '/dist/marketing-ai.js'],
  ['css/mmgr.css', '/css/mmgr.css'],
  ['dist/mmgr.min.css', '/dist/mmgr.min.css'],
  ['dist/marketing.min.css', '/dist/marketing.min.css']
];

const normalizeEol = buf => Buffer.from(buf.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
// Cloudflare injects an inline bot-management/challenge <script> into served
// HTML before </body> (live probe 2026-12-29: ~1.1 KB, not in the checkout,
// and blocked by our CSP). Strip script blocks from the LIVE page that do not
// exist verbatim in the local file, so the HTML comparison measures OUR
// release bytes instead of failing on the edge injection; any change to our
// own markup or scripts still fails.
function stripEdgeInjected(localText, liveText) {
  return liveText.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, m =>
    localText.indexOf(m) > -1 ? m : ''
  );
}
const swVersion = text => {
  const m = /const\s+CACHE\s*=\s*['"]mmgr-shell-v(\d+)['"]/.exec(String(text || ''));
  return m ? m[1] : '';
};

async function fetchLive(livePath) {
  const url =
    ORIGIN + livePath + (livePath.indexOf('?') === -1 ? '?' : '&') + 'mmgr_release=' + Date.now();
  const res = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, buf };
}

async function runPass() {
  const results = [];
  const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: detail || '' });

  // 1. Service-worker version (the release identifier the browser caches on).
  let localSw = '';
  try {
    localSw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  } catch (e) {
    localSw = '';
  }
  const localVer = swVersion(localSw);
  let liveSw = '';
  let liveVer = '';
  let liveSwOk = false;
  try {
    const r = await fetchLive('/sw.js');
    liveSw = r.buf.toString('utf8');
    liveVer = swVersion(liveSw);
    liveSwOk = r.status === 200 && !!liveVer;
  } catch (e) {
    liveVer = '';
  }
  check(
    'service worker version: local v' + (localVer || '?') + ' vs live v' + (liveVer || '?'),
    !!localVer && liveSwOk && localVer === liveVer,
    'local=' + (localVer || 'missing') + ' live=' + (liveVer || 'missing')
  );
  check(
    'live /sw.js is byte-identical to the checkout sw.js',
    !!localSw &&
      liveSwOk &&
      sha(normalizeEol(Buffer.from(localSw))) === sha(normalizeEol(Buffer.from(liveSw))),
    liveSwOk ? 'hash ' + sha(normalizeEol(Buffer.from(liveSw))).slice(0, 12) : 'unreachable'
  );

  // 2. Built assets and page shells.
  for (const [localFile, livePath] of ASSETS) {
    let localBuf;
    try {
      localBuf = fs.readFileSync(path.join(ROOT, localFile));
    } catch (e) {
      check(localFile, false, 'missing locally');
      continue;
    }
    const want = sha(normalizeEol(localBuf));
    try {
      const r = await fetchLive(livePath);
      let liveBuf = r.buf;
      if (/\.html$/.test(localFile)) {
        const localText = normalizeEol(localBuf).toString('latin1');
        const liveText = normalizeEol(liveBuf).toString('latin1');
        liveBuf = Buffer.from(stripEdgeInjected(localText, liveText), 'latin1');
      }
      const got = sha(normalizeEol(liveBuf));
      check(
        localFile + ' -> ' + livePath,
        r.status === 200 && got === want,
        'local ' +
          want.slice(0, 12) +
          ' (' +
          localBuf.length +
          'B) vs live ' +
          (r.status === 200 ? got.slice(0, 12) + ' (' + liveBuf.length + 'B)' : 'HTTP ' + r.status)
      );
    } catch (e) {
      check(localFile + ' -> ' + livePath, false, 'live fetch failed: ' + (e && e.message));
    }
  }

  // 3. Health.
  try {
    const r = await fetchLive('/api/health');
    let data = null;
    try {
      data = JSON.parse(r.buf.toString('utf8'));
    } catch (e) {
      data = null;
    }
    check(
      '/api/health reports my-manager healthy',
      r.status === 200 && !!data && data.ok === true && data.app === 'my-manager',
      'HTTP ' + r.status
    );
  } catch (e) {
    check(
      '/api/health reports my-manager healthy',
      false,
      'live fetch failed: ' + (e && e.message)
    );
  }

  return results;
}

function print(results) {
  for (const r of results) {
    console.log((r.ok ? 'PASS  ' : 'FAIL  ') + r.name + (r.detail ? '   [' + r.detail + ']' : ''));
  }
}

(async () => {
  console.log('\n=== LIVE RELEASE CHECK: ' + ORIGIN + ' vs ' + ROOT + ' ===\n');
  const deadline = Date.now() + TIMEOUT_MS;
  let results = await runPass();
  while (results.some(r => !r.ok) && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, INTERVAL_MS));
    results = await runPass();
  }
  print(results);
  const failed = results.filter(r => !r.ok);
  console.log(
    '\n' +
      (failed.length
        ? 'LIVE RELEASE FAIL (' + failed.length + ')'
        : 'LIVE RELEASE PASS (' + results.length + '/' + results.length + ')')
  );
  if (failed.length) {
    console.log(
      'A mismatch means the live origin is not serving this checkout: run `npm run deploy` from a clean staging copy (tools/deploy.cjs), then re-run this gate.'
    );
  }
  process.exit(failed.length ? 1 : 0);
})().catch(e => {
  console.error('LIVE RELEASE ERROR', e && e.message);
  process.exit(1);
});
