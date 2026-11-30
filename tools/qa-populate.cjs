#!/usr/bin/env node
/* ============================================================
   tools/qa-populate.cjs  —  GATE T-POP (Wave G, G-4)
   ------------------------------------------------------------
   FIELD-FINDINGS-DIRECTIVE-2026-10-28, G-4: "The form did not
   price that line: check the quantities" appeared when the
   quantity was fine.

   This gate drives the page's REAL MMGR_CALC_POPULATE and proves,
   for EVERY trade the picker offers, in BOTH unit systems, on BOTH
   the measured-total path and the dimensions path:

     * calcPopulate returns ok:true with a positive total, and
     * it still does so straight after a `custom` line and after a
       DIFFERENT trade (the two conditions in the report).

   The bill is cleared between calls so the 60-line cap never makes
   a good line look like a failure. It is a browser harness (needs
   serve.cjs on :8765 and Chrome); it starts serve.cjs itself.

   Usage:  node tools/qa-populate.cjs
   Registry: docs/CI-TEST-COVERAGE.md -> CI row (browser-calc).
   ============================================================ */
'use strict';
const path = require('path');
const { spawn } = require('child_process');
const ROOT = path.resolve(__dirname, '..');
const BASE = 'http://127.0.0.1:8765';
const delay = ms => new Promise(r => setTimeout(r, ms));

let passed = 0,
  failed = 0;
const log = s => process.stdout.write('[qa-pop] ' + s + '\n');
const check = (name, ok, detail) => {
  if (ok) {
    passed++;
    log('PASS  ' + name);
  } else {
    failed++;
    log(
      'FAIL  ' +
        name +
        '  <-- ' +
        JSON.stringify(detail === undefined ? null : detail).slice(0, 500)
    );
  }
};

function resolvePlaywright() {
  for (const id of ['playwright', 'playwright-core']) {
    try {
      return require(id);
    } catch (e) {
      /* next */
    }
  }
  try {
    return require(path.join(ROOT, 'node_modules', 'playwright'));
  } catch (e) {
    throw new Error('playwright is not installed');
  }
}
function chromePath() {
  try {
    const p = require(path.join(ROOT, 'tools', 'chrome-launcher.cjs')).chromePath;
    if (p) {
      return path.isAbsolute(p) ? p : path.join(ROOT, p);
    }
  } catch (e) {}
  return undefined;
}
async function ensureServer() {
  try {
    const h = await fetch(BASE + '/calculator.html');
    if (h.ok) {
      return null;
    }
  } catch (e) {}
  log('starting serve.cjs for this run');
  const srv = spawn(process.execPath, ['serve.cjs'], { cwd: ROOT, stdio: 'ignore' });
  for (let i = 0; i < 30; i++) {
    await delay(1000);
    try {
      const h = await fetch(BASE + '/calculator.html');
      if (h.ok) {
        return srv;
      }
    } catch (e) {}
  }
  throw new Error('serve.cjs did not come up on :8765');
}

(async () => {
  const { chromium } = resolvePlaywright();
  let srv = null;
  let browser = null;
  try {
    srv = await ensureServer();
    browser = await chromium.launch({ headless: true, executablePath: chromePath() });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      try {
        if (!localStorage.getItem('mmgr_calc_fx')) {
          localStorage.setItem(
            'mmgr_calc_fx',
            JSON.stringify({ JMD: { per: '158', asOf: '2026-01-15', seeded: true } })
          );
        }
      } catch (e) {}
    });
    await page.route('**/api/auth/me', route =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, user: { email: 'owner@example.com' } })
      })
    );
    await page.goto(BASE + '/calculator.html', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.MMGR_CALC_POPULATE, null, { timeout: 20000 });

    const info = await page.evaluate(() => {
      const sel = document.getElementById('calc-work');
      const W = window.__calcEngine.work();
      const keys = Array.from(sel.options)
        .map(o => o.value)
        .filter(v => v && v !== 'book' && v !== 'custom');
      const meta = {};
      Object.keys(W).forEach(k => {
        meta[k] = { d2: !!W[k].d2, d3: !!W[k].d3, name: W[k].name || W[k].label || k };
      });
      return { keys, meta };
    });
    check(
      'T-POP the picker offers the trade set (>= 40)',
      info.keys.length >= 40,
      info.keys.length
    );

    const runOne = (v, meta) =>
      page.evaluate(
        ([val, m]) => {
          try {
            localStorage.setItem('mmgr_calc_boq', '[]');
          } catch (e) {}
          let proposal;
          if (val.kind === 'measured') {
            proposal = { work: val.k, units: val.u, measuredQty: 100 };
          } else {
            proposal = { work: val.k, units: val.u, d1: 10 };
            if (m && m.d2) {
              proposal.d2 = 3;
            }
            if (m && m.d3) {
              proposal.d3 = 1;
            }
          }
          try {
            return { proposal, r: window.MMGR_CALC_POPULATE(proposal) };
          } catch (e) {
            return { proposal, r: { ok: false, error: 'THREW ' + String(e).slice(0, 140) } };
          }
        },
        [v, meta]
      );

    const bad = [];
    for (const k of info.keys) {
      const meta = info.meta[k] || {};
      for (const u of ['metric', 'imperial']) {
        for (const kind of ['measured', 'dims']) {
          const out = await runOne({ k, u, kind }, meta);
          const r = out.r || {};
          if (r.ok !== true || !(Number(r.total) > 0)) {
            bad.push({ k, u, kind, proposal: out.proposal, r });
          }
        }
      }
    }
    check(
      'T-POP every trade prices in BOTH units on BOTH paths (' + info.keys.length * 4 + ' cases)',
      bad.length === 0,
      bad.slice(0, 8)
    );

    // The two report conditions, with the owner's exact proposal.
    const afterCustom = await page.evaluate(() => {
      try {
        localStorage.setItem('mmgr_calc_boq', '[]');
      } catch (e) {}
      const c = window.MMGR_CALC_POPULATE({
        custom: { label: 'temp line', unit: 'm2', qty: 10, rate: 98765, source: 'user' },
        units: 'metric',
        note: 'temp'
      });
      const w = window.MMGR_CALC_POPULATE({
        work: 'blockwall',
        units: 'imperial',
        measuredQty: 5000
      });
      return { custom: c, work: w };
    });
    check(
      'T-POP the owner proposal prices straight after a custom line',
      afterCustom.work && afterCustom.work.ok === true && Number(afterCustom.work.total) > 0,
      afterCustom
    );

    const afterTrade = await page.evaluate(() => {
      try {
        localStorage.setItem('mmgr_calc_boq', '[]');
      } catch (e) {}
      const first = window.MMGR_CALC_POPULATE({ work: 'siteprep', units: 'metric', d1: 5, d2: 5 });
      const w = window.MMGR_CALC_POPULATE({
        work: 'blockwall',
        units: 'imperial',
        measuredQty: 5000
      });
      return { first, work: w };
    });
    check(
      'T-POP the owner proposal prices straight after a different trade',
      afterTrade.work && afterTrade.work.ok === true && Number(afterTrade.work.total) > 0,
      afterTrade
    );

    // The honest-message contract: an impossible work key must NOT blame the
    // quantity and must name the item / state that it could not be selected.
    const honest = await page.evaluate(() => {
      try {
        return window.MMGR_CALC_POPULATE({ work: '__no_such_trade__', units: 'metric', d1: 1 });
      } catch (e) {
        return { ok: false, error: 'THREW ' + String(e).slice(0, 120) };
      }
    });
    const honestText = String((honest && honest.error) || '');
    check(
      'T-POP a line that cannot be selected never blames the quantity',
      honestText.length > 0 && !/check the quantities/i.test(honestText),
      honest
    );

    // ---- C2b (owner 2026-11-30): one typed rate is enough ----------------
    // The rate book carries LABOUR rates and materials are the user's own
    // figure, so a labour-only line must price in the local currency. The
    // missing side is ZERO, never the US-dollar model, and a line with
    // NOTHING typed still refuses instead of relabelling USD as J$.
    const c2b = await page.evaluate(() => {
      const E = window.__calcEngine;
      const base = {
        work: 'render',
        units: 'metric',
        d1: 10,
        d2: 3,
        currency: 'JMD',
        basis: 'measured',
        _fxMissing: true,
        _bookCovers: false
      };
      const withLab = Object.assign({}, base, { rateLab: '900' });
      const withMat = Object.assign({}, base, { rateMat: '450' });
      const withBoth = Object.assign({}, base, { rateMat: '450', rateLab: '900' });
      const withNothing = Object.assign({}, base);
      const bookTrade = Object.assign({}, base, { work: 'blockwall', _bookCovers: true });
      return {
        lab: E.computeFor(withLab),
        mat: E.computeFor(withMat),
        both: E.computeFor(withBoth),
        none: E.computeFor(withNothing),
        book: E.computeFor(bookTrade)
      };
    });
    check(
      'C2b a labour-only line prices in JMD',
      !c2b.lab.error && Number(c2b.lab.total) > 0 && Number(c2b.lab.lab) > 0,
      c2b.lab && (c2b.lab.error || { total: c2b.lab.total, lab: c2b.lab.lab })
    );
    check(
      'C2b the absent material side is ZERO, not a USD model rate',
      !c2b.lab.error && Number(c2b.lab.mat) === 0 && Number(c2b.lab.mr) === 0,
      c2b.lab && { mat: c2b.lab.mat, mr: c2b.lab.mr }
    );
    check(
      'C2b a material-only line prices too, with zero labour',
      !c2b.mat.error && Number(c2b.mat.mat) > 0 && Number(c2b.mat.lab) === 0,
      c2b.mat && (c2b.mat.error || { mat: c2b.mat.mat, lab: c2b.mat.lab })
    );
    check(
      'C2b both sides typed price above labour alone',
      !c2b.both.error && Number(c2b.both.total) > Number(c2b.lab.total),
      c2b.both && { total: c2b.both.total, labOnly: c2b.lab.total }
    );
    check(
      'C2b an empty line still refuses, with the fx-missing code',
      !!c2b.none.error && c2b.none.code === 'fx-missing',
      c2b.none && { error: c2b.none.error, code: c2b.none.code }
    );
    check(
      'C2b the refusal names the labour rate for a trade the book lacks',
      /labour rate/i.test(String((c2b.none && c2b.none.error) || '')),
      c2b.none && c2b.none.error
    );
    check(
      'C2b a book-covered trade is pointed at the rate book instead',
      !!c2b.book.error && /Rate Book/.test(String(c2b.book.error || '')),
      c2b.book && c2b.book.error
    );

    await ctx.close();
  } catch (e) {
    failed++;
    log('FATAL ' + (e && e.message));
  } finally {
    if (browser) {
      try {
        await browser.close();
      } catch (e) {}
    }
    if (srv) {
      try {
        srv.kill();
      } catch (e) {}
    }
  }
  log('==== T-POP: ' + passed + ' passed / ' + failed + ' failed ====');
  process.exit(failed ? 1 : 0);
})();
