/* ============================================================
   My MaNaGeR - error-relay coverage gate (owner 2026-11-30)
   ------------------------------------------------------------
   The central error logbook only works if EVERY served page loads the
   relay. This gate is the single place that proves it, so a new page
   cannot silently ship without a reporter and a future edit cannot drop
   one from an existing page.

   It checks:
     1. every root *.html carries exactly one relay <script> tag;
     2. the relay file exists and has the required API + endpoints;
     3. sw.js precaches the relay and does NOT precache the private page;
     4. worker.js gates BOTH /errors spellings to the owner;
     5. src/router.js wires the four /api/errors routes;
     6. migrations/0043_client_errors.sql exists;
     7. privacy.html discloses the diagnostics and their storage keys.

   Usage:  node tools/verify-error-relay-coverage.cjs
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
let failed = 0;
const fail = m => {
  console.log('  FAIL  ' + m);
  failed++;
};
const pass = m => console.log('  PASS  ' + m);
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

console.log('\n=== ERROR RELAY COVERAGE ===');

// 1. every served page loads the relay exactly once
const html = fs.readdirSync(ROOT).filter(f => f.endsWith('.html'));
const missing = [];
const duplicated = [];
html.forEach(f => {
  const src = read(f);
  const count = (src.match(/<script[^>]+src=["']js\/mmgr-error-relay\.js/g) || []).length;
  if (count === 0) {
    missing.push(f);
  } else if (count > 1) {
    duplicated.push(f + ' (' + count + ')');
  }
});
if (missing.length) {
  fail(missing.length + ' page(s) do not load js/mmgr-error-relay.js: ' + missing.join(', '));
} else {
  pass('all ' + html.length + ' HTML pages load the relay');
}
if (duplicated.length) {
  fail('page(s) load the relay more than once: ' + duplicated.join(', '));
} else {
  pass('no page loads the relay twice');
}

// 2. the relay defines the API and posts to the right endpoints
const relayPath = 'js/mmgr-error-relay.js';
if (!fs.existsSync(path.join(ROOT, relayPath))) {
  fail(relayPath + ' is missing');
} else {
  const relay = read(relayPath);
  const needs = [
    ['reportError', /reportError\s*=/],
    ['reportSuccess', /reportSuccess\s*=/],
    ['reportHandled', /reportHandled\s*=/],
    ['window error hook', /addEventListener\(\s*'error'/],
    ['unhandledrejection hook', /addEventListener\(\s*'unhandledrejection'/],
    ['CSP violation hook', /securitypolicyviolation/],
    ['CSP report-only filter', /disposition\s*===\s*'report'/],
    ['CSP third-party filter', /blockedURI/],
    ['console.error hook', /console\.error\s*=/],
    ['XHR hook', /XMLHttpRequest/],
    ['resource classification', /KIND_RESOURCE\s*=\s*'resource'/],
    ['noise filter', /function isNoise/],
    ['abort filter', /function isAbort/],
    ['extension filter', /function fromExtension/],
    ['report endpoint', /\/api\/errors\/report/],
    ['resolve endpoint', /\/api\/errors\/resolve/]
  ];
  const absent = needs.filter(([, re]) => !re.test(relay)).map(([name]) => name);
  if (absent.length) {
    fail(relayPath + ' is missing: ' + absent.join(', '));
  } else {
    pass(relayPath + ' captures every fault class and both endpoints');
  }
  if (/Math\.random/.test(relay)) {
    fail(relayPath + ' uses Math.random - the device token must use crypto');
  } else {
    pass(relayPath + ' uses no weak randomness');
  }
  // Every kind the relay can send must be one the server accepts, or the row
  // silently loses its label.
  const serverKinds = (read('src/errors.js').match(/const KINDS = \[([\s\S]*?)\]/) || [])[1] || '';
  const relayKinds = Array.from(relay.matchAll(/KIND_[A-Z]+\s*=\s*'([a-z]+)'/g)).map(m => m[1]);
  const unlabelled = relayKinds.filter(k => serverKinds.indexOf("'" + k + "'") === -1);
  if (!relayKinds.length || unlabelled.length) {
    fail(
      'relay kinds are not all accepted by src/errors.js: ' +
        (unlabelled.join(', ') || 'none found')
    );
  } else {
    pass('all ' + relayKinds.length + ' relay kinds are accepted by the server');
  }
}

// 3. the shell carries the relay but never the private page
const sw = read('sw.js');
if (/['"]js\/mmgr-error-relay\.js['"]/.test(sw)) {
  pass('sw.js precaches the relay');
} else {
  fail('sw.js does not precache js/mmgr-error-relay.js');
}
if (/['"]errors\.html['"]/.test(sw)) {
  fail('sw.js precaches errors.html - the private page must stay out of the shell');
} else {
  pass('sw.js keeps the private errors.html out of the shell');
}

// 4. the Worker gates both /errors spellings
const worker = read('worker.js');
const gatesErrors =
  worker.indexOf("'/errors'") > -1 &&
  worker.indexOf("'/errors.html'") > -1 &&
  /ADMIN_OWNER_EMAIL/.test(worker);
if (gatesErrors) {
  pass('worker.js gates /errors and /errors.html to the owner');
} else {
  fail('worker.js does not gate both /errors spellings to the owner');
}

// 5. the router wires the four routes
const router = read('src/router.js');
const routes = [
  '/api/errors/report',
  '/api/errors/resolve',
  '/api/errors/list',
  '/api/errors/close'
];
const unwired = routes.filter(r => router.indexOf("'" + r + "'") === -1);
if (unwired.length) {
  fail('src/router.js is missing route(s): ' + unwired.join(', '));
} else {
  pass('src/router.js wires all four /api/errors routes');
}

// 6. the migrations exist
const missingMigrations = [
  'migrations/0043_client_errors.sql',
  'migrations/0044_client_error_kinds.sql'
].filter(f => !fs.existsSync(path.join(ROOT, f)));
if (missingMigrations.length) {
  fail('missing migration(s): ' + missingMigrations.join(', '));
} else {
  pass('both logbook migrations exist');
}

// 7. the logbook page shows the kind, so the classification is usable
const page = read('errors.html');
const pageJs = read('js/errors.js');
if (/el-kind/.test(page) && /el-kind/.test(pageJs) && /kind/.test(pageJs)) {
  pass('the logbook page renders a kind tag per row');
} else {
  fail('the logbook page does not render the error kind');
}

// 8. the privacy page discloses the feature and its storage keys
const privacy = read('privacy.html');
const disclosures = ['Operational Error Diagnostics', 'mmgr_err_device', 'mmgr_err_queue'];
const undisclosed = disclosures.filter(s => privacy.indexOf(s) === -1);
if (undisclosed.length) {
  fail('privacy.html does not disclose: ' + undisclosed.join(', '));
} else {
  pass('privacy.html discloses the diagnostics and storage keys');
}

console.log(
  '\n' + (failed ? 'ERROR RELAY COVERAGE FAIL (' + failed + ')' : 'ERROR RELAY COVERAGE PASS')
);
process.exit(failed ? 1 : 0);
