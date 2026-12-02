/* ============================================================
   My MaNaGeR - PPC and GOJEP applicant tool gate (2026-12-01)
   ------------------------------------------------------------
   The PPC tool is content-heavy and mostly invisible to the other gates:
   it renders from src/ppc/content.js, ships one client module and one
   stylesheet, and writes to D1 through src/ppc/api.js. A silent content
   edit (a renamed item id, an em dash, a fee that was never verified)
   would break saved applicant progress without failing any existing
   harness. This gate is the single place that proves the contract.

   It checks:
     1. content module shape: version, verified date, five tracks, grades;
     2. every track resolves a plan whose phases and items carry the
        required fields, with unique ids;
     3. the frozen item-id set still exists (ids are permanent, copy is not);
     4. fees: grades 1 to 3 publish a verified figure, grades 4 and 5 do not;
     5. progress maths (isItemDone / phaseDone / phaseProgress);
     6. no em dash and no en dash in the content, the rendered pages or the
        shipped client files, and no emoji in the rendered pages;
     7. the rendered page carries the intake, the help dialog, the JSON
        content block and no inline script (CSP hash list stays untouched);
     8. D1 migration, router wiring, Worker page branch, retention sweep,
        serve.cjs parity and the operator console load;
     9. the plan strip stays a compact identity block on a phone (it must
        not repeat the phase, progress or current step the panel states).

   Usage:  node tools/qa-ppc-tool.cjs
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');
let failed = 0;
let passed = 0;
const fail = m => {
  console.log('  FAIL  ' + m);
  failed++;
};
const pass = m => {
  console.log('  PASS  ' + m);
  passed++;
};
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const has = (hay, needle) => hay.indexOf(needle) > -1;

const EM_DASH = '\u2014';
const EN_DASH = '\u2013';
const EMOJI = /[\u{1F000}-\u{1FAFF}\u2600-\u27BF\u2B00-\u2BFF\uFE0F\u{1F1E6}-\u{1F1FF}]/u;

function dashScan(label, text) {
  const bad = [];
  if (has(text, EM_DASH)) {
    bad.push('em dash');
  }
  if (has(text, EN_DASH)) {
    bad.push('en dash');
  }
  if (bad.length) {
    fail(label + ' carries a ' + bad.join(' and a '));
    return false;
  }
  return true;
}

function collectStrings(value, out) {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    value.forEach(v => collectStrings(v, out));
  } else if (value && typeof value === 'object') {
    Object.keys(value).forEach(k => {
      out.push(k);
      collectStrings(value[k], out);
    });
  }
  return out;
}

/* Item ids are permanent. Copy may change freely; an id may never be
   renamed or removed, because saved applicant progress is keyed on it. */
const FROZEN_IDS = [
  'p1_reg',
  'p1_code',
  'p1_terms',
  'a2_tcc',
  'a2_threshold',
  'a2_cpv',
  'a2_tender',
  'b1_name',
  'b1_returns',
  'b1_payroll',
  'b1_arrears',
  'b2_apply',
  'b2_check',
  'b2_upload',
  'b2_diary',
  'p2_tcc',
  'p2_coj',
  'p2_dec',
  'p2_gov',
  'c3_cats',
  'c3_proof',
  'c3_fin',
  'd3_cats',
  'd3_proj',
  'd3_staff',
  'd3_org',
  'd3_fin',
  'd3_staffreuse',
  'e3_cats',
  'e3_reg',
  'e3_cv',
  'e3_refs',
  'e3_insurance',
  'p4_genop',
  'p4_finprojpers',
  'p4_apply',
  'p5_notes',
  'p5_site',
  'p5_confirm'
];

(async () => {
  console.log('\n=== PPC AND GOJEP APPLICANT TOOL ===');

  const content = await import(pathToFileURL(path.join(ROOT, 'src/ppc/content.js')).href);
  const pages = await import(pathToFileURL(path.join(ROOT, 'src/ppc/pages.js')).href);

  // ---- 1. content shape -------------------------------------------------
  if (/^\d{4}-\d{2}-\d{2}$/.test(content.CONTENT_VERSION)) {
    pass('content version is an ISO date (' + content.CONTENT_VERSION + ')');
  } else {
    fail('content version is not an ISO date: ' + content.CONTENT_VERSION);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(content.VERIFIED_ON)) {
    pass('verification date is an ISO date (' + content.VERIFIED_ON + ')');
  } else {
    fail('verification date is not an ISO date: ' + content.VERIFIED_ON);
  }

  const trackIds = Object.keys(content.TRACKS);
  if (trackIds.join('') === 'ABCDE') {
    pass('five tracks A to E');
  } else {
    fail('track set changed: ' + trackIds.join(','));
  }
  trackIds.forEach(id => {
    const t = content.TRACKS[id];
    if (!t.label || !t.summary || !t.completion) {
      fail('track ' + id + ' is missing label, summary or completion copy');
    }
  });

  if (content.HOLDINGS.length === 4) {
    pass('four intake holdings');
  } else {
    fail('expected 4 holdings, found ' + content.HOLDINGS.length);
  }

  if (content.GRADE_ORDER.join('') === '12345') {
    pass('grade order 1 to 5');
  } else {
    fail('grade order changed: ' + content.GRADE_ORDER.join(','));
  }

  // ---- 2. every plan is complete ---------------------------------------
  const seenIds = new Set();
  const problems = [];
  trackIds.forEach(id => {
    const grades = id === 'D' ? content.GRADE_ORDER : [null];
    grades.forEach(g => {
      const plan = content.resolvePhases(id, g, true);
      const label = id + (g ? ' grade ' + g : '');
      // A (GOJEP only) and B (TCC only) are deliberately two phase tracks.
      const floor = id === 'A' || id === 'B' ? 2 : 4;
      if (!Array.isArray(plan) || plan.length < floor) {
        problems.push(label + ' resolved ' + (plan ? plan.length : 'no') + ' phases');
        return;
      }
      plan.forEach(ph => {
        if (!ph.id || !ph.title || !ph.plainEnglish || !ph.afterNote) {
          problems.push(label + ' phase ' + ph.id + ' is missing a required field');
        }
        if (!Array.isArray(ph.items) || ph.items.length === 0) {
          problems.push(label + ' phase ' + ph.id + ' has no items');
          return;
        }
        ph.items.forEach(it => {
          if (!it.id || !it.title) {
            problems.push(label + ' item ' + it.id + ' is missing id or title');
          }
          if (seenIds.has(ph.id + '/' + it.id) === false) {
            seenIds.add(ph.id + '/' + it.id);
          }
        });
      });
    });
  });
  if (problems.length === 0) {
    pass('every track and Works grade resolves a complete plan');
  } else {
    problems.slice(0, 6).forEach(p => fail(p));
    if (problems.length > 6) {
      fail('... and ' + (problems.length - 6) + ' more plan problems');
    }
  }

  // unique item id inside one resolved plan
  const dupes = [];
  trackIds.forEach(id => {
    const plan = content.resolvePhases(id, id === 'D' ? '2' : null, true);
    const ids = [];
    plan.forEach(ph => ph.items.forEach(it => ids.push(it.id)));
    const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
    if (dup.length) {
      dupes.push(id + ': ' + dup.join(', '));
    }
  });
  if (dupes.length === 0) {
    pass('no duplicate item id inside any plan');
  } else {
    dupes.forEach(d => fail('duplicate item id in ' + d));
  }

  // ---- 3. frozen item ids ----------------------------------------------
  const allIds = new Set();
  trackIds.forEach(id => {
    const plan = content.resolvePhases(id, id === 'D' ? '2' : null, true);
    plan.forEach(ph => ph.items.forEach(it => allIds.add(it.id)));
  });
  const lost = FROZEN_IDS.filter(id => !allIds.has(id));
  if (lost.length === 0) {
    pass('all ' + FROZEN_IDS.length + ' frozen item ids still resolve');
  } else {
    fail('item ids removed or renamed: ' + lost.join(', '));
  }

  // ---- 4. fees ----------------------------------------------------------
  const feeProblems = [];
  ['1', '2', '3'].forEach(g => {
    const gr = content.GRADES[g];
    if (typeof gr.fee !== 'number' || gr.fee <= 0 || gr.feeVerified !== true) {
      feeProblems.push('grade ' + g + ' should publish a verified fee');
    }
  });
  ['4', '5'].forEach(g => {
    const gr = content.GRADES[g];
    if (gr.fee !== null || gr.feeVerified !== false) {
      feeProblems.push('grade ' + g + ' fee is unverified and must stay null');
    }
  });
  if (feeProblems.length === 0) {
    pass('fees: grades 1 to 3 verified, grades 4 and 5 published as a link');
  } else {
    feeProblems.forEach(p => fail(p));
  }

  // ---- 5. progress maths ------------------------------------------------
  const planD = content.resolvePhases('D', '2', true);
  const emptyState = { checked: {}, overrides: {} };
  if (content.phaseProgress(planD, emptyState).percent === 0) {
    pass('empty state reads 0 percent');
  } else {
    fail('empty state should read 0 percent');
  }
  const fullState = { checked: {}, overrides: {} };
  planD.forEach(ph =>
    ph.items.forEach(it => {
      fullState.checked[it.id] = true;
    })
  );
  const full = content.phaseProgress(planD, fullState);
  if (full.percent === 100 && full.done === full.total && full.total > 0) {
    pass('a fully ticked plan reads 100 percent (' + full.total + ' items)');
  } else {
    fail('fully ticked plan read ' + full.percent + '% (' + full.done + '/' + full.total + ')');
  }
  if (content.phaseDone(planD[0], emptyState) === false) {
    pass('an untouched phase is not done');
  } else {
    fail('an untouched phase reported done');
  }

  // ---- 6. text rules ----------------------------------------------------
  const payload = content.contentPayload();
  const strings = collectStrings(payload, []);
  const payloadText = strings.join('\n');
  if (dashScan('content payload', payloadText)) {
    pass('content payload has no em or en dash');
  }

  const pageTool = pages.renderPpcPage('tool', pages.PPC_FALLBACK_META);
  const pageHub = pages.renderPpcPage('hub', pages.PPC_FALLBACK_META);
  const pageSummary = pages.renderPpcPage('summary', pages.PPC_FALLBACK_META);
  const rendered = pageTool + pageHub + pageSummary;
  if (dashScan('rendered pages', rendered)) {
    pass('rendered pages have no em or en dash');
  }
  const emojiHit = rendered.match(EMOJI);
  if (!emojiHit) {
    pass('rendered pages carry no emoji');
  } else {
    fail('emoji in a rendered page: ' + emojiHit[0]);
  }

  ['js/ppc-tool.js', 'js/ppc-operator.js', 'css/ppc.css'].forEach(f => {
    if (dashScan(f, read(f))) {
      pass(f + ' has no em or en dash');
    }
  });

  // ---- 7. page contract -------------------------------------------------
  if (
    has(pageTool, 'id="ppc-content"') &&
    has(pageTool, 'type="application/json"') &&
    has(pageTool, '/js/ppc-tool.js')
  ) {
    pass('tool page carries the JSON content block and the client module');
  } else {
    fail('tool page is missing the content block or the client module');
  }
  if (has(pageTool, '<dialog id="ppc-help-dialog"') && has(pageTool, 'ppc-help-form')) {
    pass('tool page carries the help dialog');
  } else {
    fail('tool page is missing the help dialog');
  }
  if (has(pageTool, 'id="ppc-intake-form"') && has(pageTool, 'name="need"')) {
    pass('tool page carries the intake form');
  } else {
    fail('tool page is missing the intake form');
  }
  if (has(pageTool, '/css/ppc.css') && has(pageHub, '/css/ppc.css')) {
    pass('pages link the PPC stylesheet');
  } else {
    fail('a PPC page does not link css/ppc.css');
  }

  // A typed data block (application/json, ld+json) is never executed and is
  // not hashed by worker.js; only a bare <script> would need a CSP entry.
  const inlineScripts = (rendered.match(/<script(?![^>]*\bsrc=)[^>]*>/g) || []).filter(
    tag => !/\btype="/.test(tag)
  );
  if (inlineScripts.length === 0) {
    pass('no inline script, so the CSP hash list is untouched');
  } else {
    fail(inlineScripts.length + ' inline script tag(s) would need a CSP hash');
  }

  if (
    pages.ppcPageKind('/tools') === 'hub' &&
    pages.ppcPageKind('/tools/ppc') === 'tool' &&
    pages.ppcPageKind('/tools/ppc/apply') === 'tool' &&
    pages.ppcPageKind('/tools/ppc/summary') === 'summary' &&
    pages.ppcPageKind('/tools/other') === null
  ) {
    pass('page kinds resolve and reject unknown tool paths');
  } else {
    fail('ppcPageKind mapping changed');
  }

  // ---- 8. storage, routes and wiring -----------------------------------
  const migration = read('migrations/0045_ppc_tool.sql');
  const tables = [
    'ppc_applicants',
    'ppc_events',
    'ppc_help_requests',
    'ppc_operator_notes',
    'ppc_accounts',
    'ppc_content_versions'
  ];
  const missingTables = tables.filter(t => !has(migration, 'CREATE TABLE IF NOT EXISTS ' + t));
  if (missingTables.length === 0) {
    pass('migration creates all six PPC tables');
  } else {
    fail('migration is missing tables: ' + missingTables.join(', '));
  }
  if (/secret_hash/.test(migration) && !/secret\s+TEXT/.test(migration)) {
    pass('only a secret hash is stored, never the secret');
  } else {
    fail('migration appears to store a plaintext secret');
  }
  if (has(migration, 'ppc_applicants_short_code') || has(migration, 'short_code')) {
    pass('short code column present');
  } else {
    fail('migration has no short code column');
  }

  const router = read('src/router.js');
  const routes = [
    "'/api/ppc/content'",
    "'/api/ppc/meta'",
    "'/api/ppc/applicants'",
    "'/api/ppc/help'",
    'ppc\\/self\\/',
    '/api/ppc/operator/applicants',
    '/api/ppc/operator/content'
  ];
  const missingRoutes = routes.filter(r => !has(router, r));
  if (missingRoutes.length === 0) {
    pass('router wires every public and operator PPC route');
  } else {
    fail('router is missing: ' + missingRoutes.join(', '));
  }
  [
    'handlePpcOperatorNote',
    'handlePpcOperatorItem',
    'handlePpcOperatorStatus',
    'handlePpcOperatorGrade'
  ].forEach(h => {
    if (!has(router, h)) {
      fail('router does not call ' + h);
    }
  });

  const worker = read('worker.js');
  if (has(worker, 'ppcPageKind') && has(worker, '/tools/ppc-registration')) {
    pass('worker.js renders the PPC pages and redirects the old path');
  } else {
    fail('worker.js has no PPC page branch');
  }
  if (has(worker, 'purgeArchivedApplicants')) {
    pass('worker.js runs the 24 month retention sweep');
  } else {
    fail('worker.js does not run purgeArchivedApplicants');
  }

  const serve = read('serve.cjs');
  if (has(serve, '/tools/ppc/summary') && has(serve, 'renderPpcPage')) {
    pass('serve.cjs mirrors the PPC pages for local QA');
  } else {
    fail('serve.cjs does not serve the PPC pages');
  }

  const operator = read('operator.html');
  if (has(operator, 'js/ppc-operator.js') && has(operator, 'PPC applicants')) {
    pass('operator console loads the PPC module and its section');
  } else {
    fail('operator.html is missing the PPC section or module');
  }

  const api = read('src/ppc/api.js');
  if (has(api, 'hashSecret') && has(api, 'getSecretHash')) {
    pass('applicant reads compare a hashed secret');
  } else {
    fail('api.js does not verify the applicant secret by hash');
  }
  if (has(api, 'isOwnerSession')) {
    pass('operator routes are gated on the owner session');
  } else {
    fail('operator routes are not gated on the owner session');
  }

  const assets = read('.assetsignore');
  if (has(assets, 'ppf reg')) {
    pass('.assetsignore keeps the owner idea folder out of the upload');
  } else {
    fail('.assetsignore would publish the ppf reg mockup');
  }

  // 9. the plan strip stays a compact identity block. Phase, progress and the
  //    current step are all stated by the panel directly below it, so a strip
  //    that repeats them costs a phone three extra rows for nothing.
  const tool = read('js/ppc-tool.js');
  if (has(tool, 'ppc-strip-item is-code') && !has(tool, 'is-step') && !has(tool, 'Current step')) {
    pass('the plan strip carries no duplicate phase or current-step cell');
  } else {
    fail('the plan strip repeats the phase or current-step cell');
  }

  const css = read('css/ppc.css');
  const phoneAt = css.indexOf('@media (max-width: 639px)');
  const phone = phoneAt > -1 ? css.slice(phoneAt, phoneAt + 2000) : '';
  if (
    has(phone, 'grid-template-columns: minmax(0, 1fr);') &&
    has(phone, '.ppc-strip-item.is-phase') &&
    has(phone, '.ppc-strip-item.is-progress')
  ) {
    pass('the phone strip collapses to one column and drops the duplicate cells');
  } else {
    fail('the phone strip layout regressed to a tall multi-row grid');
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed > 0) {
    process.exit(1);
  }
})().catch(e => {
  console.log('  FAIL  harness crashed: ' + (e && e.message));
  process.exit(1);
});
