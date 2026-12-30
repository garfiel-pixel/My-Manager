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
const SCRIPT_OPEN = '<script';
const SCRIPT_CLOSE = '</script>';
function stripEdgeInjected(localText, liveText) {
  let out = '';
  let pos = 0;
  for (;;) {
    const open = liveText.indexOf(SCRIPT_OPEN, pos);
    const close = open === -1 ? -1 : liveText.indexOf(SCRIPT_CLOSE, open);
    if (close === -1) {
      out += liveText.slice(pos);
      return out;
    }
    const end = close + SCRIPT_CLOSE.length;
    const block = liveText.slice(open, end);
    out += liveText.slice(pos, open);
    if (localText.indexOf(block) > -1) {
      out += block;
    }
    pos = end;
  }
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

function readLocalSw() {
  try {
    const text = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    return { text, ver: swVersion(text) };
  } catch (e) {
    return { text: '', ver: '' };
  }
}

async function fetchLiveSw() {
  try {
    const r = await fetchLive('/sw.js');
    const text = r.buf.toString('utf8');
    const ver = swVersion(text);
    return { text, ver, ok: r.status === 200 && !!ver };
  } catch (e) {
    return { text: '', ver: '', ok: false };
  }
}

async function checkServiceWorker(check) {
  const local = readLocalSw();
  const live = await fetchLiveSw();
  check(
    'service worker version: local v' + (local.ver || '?') + ' vs live v' + (live.ver || '?'),
    Boolean(local.ver) && live.ok && local.ver === live.ver,
    'local=' + (local.ver || 'missing') + ' live=' + (live.ver || 'missing')
  );
  const localHash = sha(normalizeEol(Buffer.from(local.text)));
  const liveHash = sha(normalizeEol(Buffer.from(live.text)));
  check(
    'live /sw.js is byte-identical to the checkout sw.js',
    Boolean(local.text) && live.ok && localHash === liveHash,
    live.ok ? 'hash ' + liveHash.slice(0, 12) : 'unreachable'
  );
}

function liveBytes(localFile, localBuf, liveBuf) {
  if (!/\.html$/.test(localFile)) {
    return liveBuf;
  }
  const localText = normalizeEol(localBuf).toString('latin1');
  const liveText = normalizeEol(liveBuf).toString('latin1');
  return Buffer.from(stripEdgeInjected(localText, liveText), 'latin1');
}

function assetDetail(want, localBuf, got, liveBuf, status) {
  const mine = 'local ' + want.slice(0, 12) + ' (' + localBuf.length + 'B)';
  if (status !== 200) {
    return mine + ' vs live HTTP ' + status;
  }
  return mine + ' vs live ' + got.slice(0, 12) + ' (' + liveBuf.length + 'B)';
}

async function checkAsset(localFile, livePath, check) {
  let localBuf;
  try {
    localBuf = fs.readFileSync(path.join(ROOT, localFile));
  } catch (e) {
    check(localFile, false, 'missing locally');
    return;
  }
  const want = sha(normalizeEol(localBuf));
  try {
    const r = await fetchLive(livePath);
    const liveBuf = liveBytes(localFile, localBuf, r.buf);
    const got = sha(normalizeEol(liveBuf));
    check(
      localFile + ' -> ' + livePath,
      r.status === 200 && got === want,
      assetDetail(want, localBuf, got, liveBuf, r.status)
    );
  } catch (e) {
    check(localFile + ' -> ' + livePath, false, 'live fetch failed: ' + (e && e.message));
  }
}

function parseJson(buf) {
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch (e) {
    return null;
  }
}

async function checkHealth(check) {
  let status = 0;
  let data = null;
  try {
    const r = await fetchLive('/api/health');
    status = r.status;
    data = parseJson(r.buf);
  } catch (e) {
    status = 0;
  }
  const ok = status === 200 && !!data && data.ok === true && data.app === 'my-manager';
  check('/api/health reports my-manager healthy', ok, 'HTTP ' + status);
}

async function runPass() {
  const results = [];
  const check = (name, ok, detail) => results.push({ name, ok: !!ok, detail: detail || '' });
  await checkServiceWorker(check);
  for (const [localFile, livePath] of ASSETS) {
    await checkAsset(localFile, livePath, check);
  }
  await checkHealth(check);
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
