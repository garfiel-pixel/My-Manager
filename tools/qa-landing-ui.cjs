#!/usr/bin/env node
/* tools/qa-landing-ui.cjs - acceptance gate for UI-FIXES-SPEC.md (landing page, index.html)
   -------------------------------------------------------------------------------------
   One check per spec item (U-02 .. U-14). Every check measures the RENDERED page in a real
   browser; none of them reads source text. On the commit the spec was written against
   (6cdc5e5) almost all of them FAIL - that is the point: they fail for the reasons the spec
   names, and go green as each item lands.

   Usage:  node serve.cjs &            (separate shell)
           node tools/qa-landing-ui.cjs [--only U-07,U-09]
   Env:    QA_BASE (default http://127.0.0.1:8765), QA_CHANNEL (e.g. 'chrome')
   Needs:  playwright. Works on an unbuilt tree (it serves css/marketing.css when
           dist/marketing.min.css is missing).                                            */
'use strict';
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.env.QA_BASE || 'http://127.0.0.1:8765';
const ROOT = process.env.QA_ROOT || path.resolve(__dirname, '..');
const only = (process.argv.find(a => a.startsWith('--only=')) || '')
  .replace('--only=', '')
  .split(',')
  .filter(Boolean);
const results = [];
function check(id, label, cond, detail) {
  if (only.length && !only.includes(id)) return;
  results.push({ id, label, ok: !!cond });
  console.log(
    (cond ? 'PASS  ' : 'FAIL  ') +
      id +
      '  ' +
      label +
      (detail !== undefined ? '   [' + detail + ']' : '')
  );
}

async function newPage(browser, opts) {
  const ctx = await browser.newContext(
    Object.assign({ viewport: { width: 1440, height: 900 } }, opts || {})
  );
  const page = await ctx.newPage();
  // Unbuilt tree: dist/marketing.min.css is a build output. Serve the source stylesheet instead.
  await page.route('**/dist/marketing.min.css', async route => {
    let res = null;
    try {
      res = await route.fetch();
    } catch (e) {
      /* fall through */
    }
    if (res && res.status() === 200) return route.fulfill({ response: res });
    const css = fs.readFileSync(path.join(ROOT, 'css/marketing.css'), 'utf8');
    return route.fulfill({ status: 200, contentType: 'text/css', body: css });
  });
  return { ctx, page };
}

(async () => {
  // CI installs the playwright devDep but never downloads its browser, so a
  // bare launch() dies on "Executable doesn't exist at .../chrome-headless-shell"
  // (run 41095901556). Every other Playwright gate in the workflow pins the
  // runner's system Chrome (qa-scurve, qa-spy-nav, qa-console-stress); QA_CHANNEL
  // overrides it when a local machine only has the bundled build.
  const browser = await chromium.launch({
    channel: process.env.QA_CHANNEL || 'chrome',
    args: ['--disk-cache-size=0']
  });

  // ---------- first paint ----------
  {
    const { ctx, page } = await newPage(browser);
    await page.goto(BASE + '/index.html', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(250);
    const early = await page.evaluate(() => {
      const stage = document.querySelector('.dashboard-preview');
      return {
        heroCards: document.querySelectorAll('.hero-cards, .hero-card').length,
        stageShown: !!stage && getComputedStyle(stage).display !== 'none' && stage.offsetHeight > 0,
        poster: !!document.querySelector('.dashboard-preview img[fetchpriority=high]')
      };
    });
    check(
      'U-08',
      'no fallback white hero cards in the DOM',
      early.heroCards === 0,
      'found ' + early.heroCards
    );
    check(
      'U-08',
      'the dashboard reserves its space at first paint',
      early.stageShown && early.poster,
      JSON.stringify(early)
    );
    await ctx.close();
  }

  // ---------- main page, desktop ----------
  const { ctx, page } = await newPage(browser);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 160)));
  await page.goto(BASE + '/index.html', { waitUntil: 'load' });
  await page.waitForTimeout(4500);

  // U-03 buttons
  const btns = await page.evaluate(() =>
    [...document.querySelectorAll('.btn')]
      .filter(b => b.offsetWidth > 0)
      .map(b => ({
        t: b.textContent.trim().slice(0, 18),
        r: getComputedStyle(b).borderTopLeftRadius,
        h: Math.round(b.getBoundingClientRect().height),
        hero: !!b.closest('.hero-cta, .pb-cta')
      }))
  );
  check(
    'U-03',
    'every .btn on the page has an 8px radius',
    btns.length > 0 && btns.every(b => b.r === '8px'),
    JSON.stringify([...new Set(btns.map(b => b.r))])
  );
  check(
    'U-03',
    'hero and band CTAs are the large size (>= 48px tall)',
    btns.filter(b => b.hero).every(b => b.h >= 48),
    JSON.stringify(btns.filter(b => b.hero).map(b => b.h))
  );
  check(
    'U-03',
    'header Get Started is 40px tall',
    btns.some(b => b.t === 'Get Started' && b.h === 40)
  );

  // U-04 pills
  const pills = await page.evaluate(() => {
    const out = [];
    document.querySelectorAll('body *').forEach(e => {
      if (e.closest('.ft-perf, .tour-choices button')) return; // a toggle switch is allowed to be a pill
      const r = e.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.width === r.height) return;
      const st = getComputedStyle(e);
      if (st.display === 'none' || st.visibility === 'hidden') return;
      const rad = parseFloat(st.borderTopLeftRadius);
      if (!rad) return;
      const half = Math.min(r.width, r.height) / 2;
      const eff =
        st.borderTopLeftRadius.indexOf('%') > -1 ? (rad / 100) * Math.min(r.width, r.height) : rad;
      if (eff >= half - 0.5 && Math.max(r.width, r.height) > 24)
        out.push(e.className.toString().split(' ')[0] || e.tagName);
    });
    return out;
  });
  check(
    'U-04',
    'pills are reserved for the tour selection and performance switch',
    pills.length === 0,
    pills.length + ' pills: ' + [...new Set(pills)].join(',')
  );
  const round = await page.evaluate(() =>
    [...document.querySelectorAll('.feat-btn')]
      .filter(b => b.offsetWidth)
      .map(b => getComputedStyle(b).borderTopLeftRadius)
  );
  check(
    'U-04',
    'carousel/arrow buttons (if present) are rounded squares, not circles',
    round.every(r => r === '8px'),
    JSON.stringify(round)
  );

  // U-05 gold ramp
  const ramp = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    const v = n => cs.getPropertyValue(n).trim().toLowerCase();
    return {
      g50: v('--gold-50'),
      g100: v('--gold-100'),
      g300: v('--gold-300'),
      g500: v('--gold-500'),
      g700: v('--gold-700')
    };
  });
  check(
    'U-05',
    '--gold-500 is the bullion gold, --gold-700 is the bronze text step',
    ramp.g500 === '#d4af37' && ramp.g700 === '#7a5a0b',
    JSON.stringify(ramp)
  );
  const amber = ['#f59e0b', '#b45309', '#fcd34d', '#fef3c7', '#fffbeb'];
  check(
    'U-05',
    'no amber (Tailwind) hex left in the gold ramp',
    !Object.values(ramp).some(x => amber.includes(x)),
    JSON.stringify(ramp)
  );

  check(
    'U-10',
    'hero uses a real dashboard and no animation stage',
    (await page.locator('.hero .dashboard-preview img').count()) === 1 &&
      (await page.locator('#hero-globe').count()) === 0
  );
  check(
    'U-09',
    'schedule and board follow the dashboard once each',
    (await page
      .locator('.tour-views img')
      .evaluateAll(els => els.map(el => el.getAttribute('src')).join(','))) ===
      'images/workspace-gantt.webp,images/workspace-kan.webp,images/workspace-risk.webp,images/workspace-wbs.webp,images/workspace-ai.webp'
  );
  const previews = await page.evaluate(() => {
    const imgs = [...document.querySelectorAll('.dashboard-preview img, .tour-views img')];
    return {
      links: document.querySelectorAll('.dashboard-preview a, .tour-views a').length,
      imgs: imgs.length,
      draggable: imgs.filter(i => i.getAttribute('draggable') !== 'false').length,
      zoomCursors: imgs.filter(i => getComputedStyle(i).cursor === 'zoom-in').length
    };
  });
  check(
    'U-09',
    'product previews are presentation images, not links',
    previews.links === 0 &&
      previews.imgs === 6 &&
      previews.draggable === 0 &&
      previews.zoomCursors === 0,
    JSON.stringify(previews)
  );

  check(
    'U-14',
    'no competing side rail',
    (await page.locator('.dot-rail-navigation').count()) === 0
  );

  // U-07 dropdown
  await page.locator('.site-nav a.nav-link', { hasText: 'Features' }).first().hover();
  await page.waitForTimeout(700);
  const dd = await page.evaluate(() => {
    const m = document.querySelector('.nav-dd.is-open .nav-dd-menu');
    if (!m) return null;
    const list = m.querySelector('.nav-dd-list');
    const r = m.getBoundingClientRect();
    const trig = document.querySelector('.nav-dd.is-open > a.nav-link').getBoundingClientRect();
    return {
      h: Math.round(r.height),
      w: Math.round(r.width),
      listDisplay: list ? getComputedStyle(list).display : null,
      descs: m.querySelectorAll('.nav-dd-desc').length,
      heads: m.querySelectorAll('.nav-dd-head').length,
      icons: m.querySelectorAll('.nav-dd-ico').length,
      rows: m.querySelectorAll('.nav-dd-item').length,
      underTrigger: r.left <= trig.left + trig.width / 2 && r.right >= trig.left + trig.width / 2
    };
  });
  check('U-07', 'Features menu opens', !!dd);
  if (dd) {
    check(
      'U-07',
      'menu is no taller than 460px (columns really render)',
      dd.h <= 460,
      'h=' + dd.h + ' list display=' + dd.listDisplay
    );
    check(
      'U-07',
      'every row has a one-line description (>= 15)',
      dd.descs >= 15,
      'descriptions=' + dd.descs
    );
    check('U-07', 'group headings present (>= 3)', dd.heads >= 3, 'headings=' + dd.heads);
    check('U-07', 'every row has an icon tile', dd.icons >= 15, 'icons=' + dd.icons);
    check('U-07', 'all 15 feature rows still present', dd.rows >= 15, 'rows=' + dd.rows);
    check('U-07', 'panel sits under its trigger', dd.underTrigger);
  }
  await page.mouse.move(5, 500);
  await page.waitForTimeout(400);

  // Test rest independently of the previous dropdown's hover and keyboard focus.
  await page.mouse.move(1350, 800);
  await page.reload({ waitUntil: 'load' });
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.mouse.move(1370, 780);
  await page.waitForFunction(
    () => {
      const header = document.querySelector('.site-header');
      return (
        header.dataset.scrolled === 'false' &&
        !header.matches(':hover,:focus-within') &&
        getComputedStyle(header).backdropFilter === 'none'
      );
    },
    null,
    { timeout: 5000 }
  );
  const matte = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        '.bento .fcard,.step,.why-card,.who-card,.sol-card,.hstat,.aud-item:not(.role-card)'
      )
    ).map(el => {
      const style = getComputedStyle(el);
      return (
        style.boxShadow === 'none' &&
        style.backgroundImage === 'none' &&
        style.backgroundColor.startsWith('rgb(') &&
        style.backdropFilter === 'none'
      );
    })
  );
  check(
    'U-06',
    'reading cards have a solid fill without rim shadows, gradients or blur',
    matte.length >= 20 && matte.every(Boolean),
    matte
  );
  const top = await page.evaluate(() => {
    const h = document.querySelector('.site-header');
    const s = getComputedStyle(h),
      a = getComputedStyle(h, '::after');
    const alpha = c => {
      const m = c.match(/[\d.]+/g);
      return m && m.length > 3 ? +m[3] : 1;
    };
    return {
      scrolled: h.getAttribute('data-scrolled'),
      bgAlpha: alpha(s.backgroundColor),
      blur: s.backdropFilter,
      afterBlur: a.backdropFilter,
      afterOpacity: +a.opacity
    };
  });
  await page.evaluate(() => window.scrollTo(0, 1400));
  await page.waitForTimeout(700);
  const low = await page.evaluate(() => {
    const h = document.querySelector('.site-header');
    const s = getComputedStyle(h),
      a = getComputedStyle(h, '::after');
    return {
      scrolled: h.getAttribute('data-scrolled'),
      blur: s.backdropFilter,
      afterBlur: a.backdropFilter,
      afterOpacity: +a.opacity
    };
  });
  check(
    'U-06',
    'at the top the header is solid dark (alpha 1, no blur)',
    top.scrolled === 'false' &&
      top.bgAlpha === 1 &&
      (top.blur === 'none' || top.blur === '') &&
      (top.afterOpacity === 0 || top.afterBlur === 'none'),
    JSON.stringify(top)
  );
  const blurOn = x =>
    (x.blur && x.blur !== 'none') ||
    (x.afterBlur && x.afterBlur !== 'none' && x.afterOpacity > 0.9);
  check(
    'U-06',
    'scrolled into the page the header turns translucent and blurred',
    low.scrolled === 'true' && blurOn(low),
    JSON.stringify(low)
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(700);
  const back = await page.evaluate(() =>
    document.querySelector('.site-header').getAttribute('data-scrolled')
  );
  check('U-06', 'back at the top it returns to solid dark', back === 'false', String(back));

  // U-11 / U-12 / U-13 sections
  await page.evaluate(() => document.getElementById('features').scrollIntoView());
  await page.waitForTimeout(900);
  const feat = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map(e => e.id);
    const dup = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
    const art = document.querySelector('#f-wbs .fc-art');
    const ic = document.querySelector('#f-wbs .fc-icon');
    const voice = document.querySelector('#f-voice .fc-icon use');
    return {
      tags: document.querySelectorAll('.fc-tag').length,
      dup,
      artW: art ? art.offsetWidth : 0,
      iconBg: ic ? getComputedStyle(ic).backgroundImage : '',
      voiceIcon: voice ? voice.getAttribute('href') : '',
      cards: document.querySelectorAll('#features .fcard').length
    };
  });
  check('U-11', 'no category chips on the feature cards', feat.tags === 0, 'chips=' + feat.tags);
  check(
    'U-11',
    'no watermark competes with the feature description',
    feat.artW === 0,
    'width=' + feat.artW
  );
  check('U-11', 'feature icon has no gradient', feat.iconBg === 'none', feat.iconBg.slice(0, 40));
  check(
    'U-11',
    'Voice card uses a microphone icon, not a camera',
    /i-mic/.test(feat.voiceIcon),
    feat.voiceIcon
  );
  check(
    'U-12',
    'no duplicate ids (slider clones removed)',
    feat.dup.length === 0,
    JSON.stringify(feat.dup)
  );
  check(
    'U-12',
    'exactly the 16 real cards exist (no clones)',
    feat.cards === 16,
    'cards=' + feat.cards
  );
  const slide = await page.evaluate(
    () =>
      new Promise(res => {
        const f = document.querySelector('.features');
        const a = f.scrollLeft;
        setTimeout(() => res(Math.abs(f.scrollLeft - a)), 4200);
      })
  );
  check(
    'U-12',
    'the feature area does not move by itself (no auto-slide in 4.2 s)',
    slide === 0,
    'moved ' + slide + 'px'
  );

  const band = await page.evaluate(() => ({
    brand: document.querySelectorAll('.pb-brand').length,
    phases: document.querySelectorAll('.phase-rail > li').length
  }));
  check('U-13', 'no "My MaNaGeR" pill on the photo bands', band.brand === 0, 'pills=' + band.brand);
  check('U-13', 'phase rail lists 5 phases', band.phases === 5, 'phases=' + band.phases);

  // U-02 icons / manifest
  const man = await (await page.request.get(BASE + '/manifest.webmanifest')).json();
  const has = (size, purpose) =>
    (man.icons || []).some(i => i.sizes === size && i.purpose === purpose && /\.png$/.test(i.src));
  check(
    'U-02',
    'manifest has 192 + 512 "any" and 192 + 512 "maskable" PNG icons',
    has('192x192', 'any') &&
      has('512x512', 'any') &&
      has('192x192', 'maskable') &&
      has('512x512', 'maskable'),
    JSON.stringify((man.icons || []).map(i => i.sizes + ':' + i.purpose))
  );
  const sizesOk = [];
  for (const i of man.icons || []) {
    const dim = await page.evaluate(
      u =>
        new Promise(r => {
          const im = new Image();
          im.onload = () => r(im.naturalWidth + 'x' + im.naturalHeight);
          im.onerror = () => r('missing');
          im.src = u;
        }),
      BASE + '/' + i.src
    );
    sizesOk.push(dim === i.sizes);
  }
  check(
    'U-02',
    'every manifest icon is the size it declares (and square)',
    sizesOk.length > 0 && sizesOk.every(Boolean),
    JSON.stringify(sizesOk)
  );
  const links = await page.evaluate(() => ({
    apple: (document.querySelector('link[rel="apple-touch-icon"]') || {}).href || '',
    svg: !!document.querySelector('link[rel="icon"][type="image/svg+xml"]'),
    og: (document.querySelector('meta[property="og:image"]') || {}).content || ''
  }));
  const apple = await page.evaluate(
    u =>
      new Promise(r => {
        if (!u) return r(null);
        const im = new Image();
        im.crossOrigin = 'anonymous';
        im.onload = () => {
          const c = document.createElement('canvas');
          c.width = im.naturalWidth;
          c.height = im.naturalHeight;
          const x = c.getContext('2d');
          x.drawImage(im, 0, 0);
          r({
            w: im.naturalWidth,
            a: [
              x.getImageData(0, 0, 1, 1).data[3],
              x.getImageData(c.width - 1, c.height - 1, 1, 1).data[3]
            ]
          });
        };
        im.onerror = () => r(null);
        im.src = u;
      }),
    links.apple ? BASE + new URL(links.apple, BASE).pathname : ''
  );
  check(
    'U-02',
    'apple-touch-icon is 180px and fully opaque (iOS fills transparency with black)',
    !!apple && apple.w === 180 && apple.a[0] === 255 && apple.a[1] === 255,
    JSON.stringify(apple)
  );
  check('U-02', 'SVG favicon link present', links.svg);
  const ico = await page.request.get(BASE + '/favicon.ico');
  check(
    'U-02',
    '/favicon.ico exists (browsers request it by default)',
    ico.status() === 200,
    'status ' + ico.status()
  );
  check(
    'U-02',
    'og:image is a raster image (png/jpg/webp), not SVG',
    /\.(png|jpe?g|webp)(\?|$)/i.test(links.og),
    links.og
  );

  check('U-00', 'no uncaught page errors', errors.length === 0, errors.join(' | '));
  await ctx.close();

  // ---------- reduced motion ----------
  {
    const { ctx: c2, page: p2 } = await newPage(browser, { reducedMotion: 'reduce' });
    await p2.goto(BASE + '/index.html', { waitUntil: 'load' });
    await p2.waitForTimeout(2500);
    await p2.locator('.site-nav a.nav-link', { hasText: 'Features' }).first().hover();
    await p2.waitForTimeout(500);
    const rm = await p2.evaluate(() => {
      const m = document.querySelector('.nav-dd.is-open .nav-dd-menu');
      const h = document.querySelector('.site-header');
      const dur = e =>
        e
          ? Math.max(
              ...getComputedStyle(e)
                .transitionDuration.split(',')
                .map(s => parseFloat(s) * (s.includes('ms') ? 0.001 : 1))
            )
          : null;
      return {
        menuT: dur(m),
        menuTransform: m ? getComputedStyle(m).transform : null,
        headerT: dur(h)
      };
    });
    await p2.waitForTimeout(1500);
    check(
      'U-07',
      'reduced motion: dropdown uses an opacity-only fade (no transform)',
      rm.menuTransform === 'none' || rm.menuTransform === 'matrix(1, 0, 0, 1, 0, 0)',
      JSON.stringify(rm)
    );
    check(
      'U-09',
      'reduced motion keeps a static dashboard image',
      await p2
        .locator('.dashboard-preview img')
        .evaluate(el => el.naturalWidth > 0 && getComputedStyle(el).animationName === 'none')
    );

    /* OWNER 2026-11-10: Reduce Motion removes MOVEMENT, not state changes.
       The strip must still walk, but as a cross-fade in place: no travelling
       cursor and no scaled node. And a plain state change (a card's hover /
       focus) must still ease instead of being cut to 0.01ms - that cut is
       what made the page feel jumpy. */
    await p2.mouse.move(2, 2);
    await p2.evaluate(() =>
      document.querySelector('.phase-rail').scrollIntoView({ block: 'center', behavior: 'instant' })
    );
    await p2.waitForTimeout(900);
    const rmRail = () =>
      p2.evaluate(() => {
        const lis = [...document.querySelectorAll('.phase-rail li')];
        const lit = document.querySelector('.phase-rail li.is-phase');
        return {
          index: lit ? lis.indexOf(lit) : -1,
          cursors: document.querySelectorAll('.phase-rail .phase-cursor').length,
          scale: lit ? getComputedStyle(lit, '::before').transform : null
        };
      });
    const rr1 = await rmRail();
    await p2.waitForTimeout(2700);
    const rr2 = await rmRail();
    check(
      'U-10',
      'reduced motion: the lifecycle strip still walks',
      rr1.index > -1 && rr2.index > -1 && rr1.index !== rr2.index,
      { before: rr1.index, after: rr2.index }
    );
    check(
      'U-11',
      'reduced motion: no travelling cursor is created',
      rr2.cursors === 0,
      rr2.cursors
    );
    check(
      'U-12',
      'reduced motion: the lit node cross-fades instead of scaling',
      rr2.scale === 'none' || /matrix\(1, 0, 0, 1/.test(rr2.scale || ''),
      rr2.scale
    );
    const rmCardT = await p2.evaluate(() => {
      const c = document.querySelector('.fcard');
      return c ? getComputedStyle(c).transitionDuration : null;
    });
    check(
      'U-13',
      'reduced motion: state changes still ease (not cut to 0.01ms)',
      !!rmCardT && parseFloat(rmCardT) >= 0.1,
      rmCardT
    );
    await c2.close();
  }

  /* ---- WAVE L (owner 2026-11-10): the motion pass ----
     The lifecycle strip lights one phase at a time, the audience cards take
     turns, the bento pushes the incoming card forward, the reveal reverses
     smoothly when you scroll back up, and the gold CTA no longer carries the
     pale sticker rim. Each check measures the rendered page. */
  {
    const { ctx: c3, page: p3 } = await newPage(browser, {
      viewport: { width: 1440, height: 900 }
    });
    const errs = [];
    p3.on('pageerror', e => errs.push(String(e)));
    await p3.goto(BASE + '/index.html', { waitUntil: 'load' });
    await p3.waitForTimeout(800);

    await p3.evaluate(() =>
      document.querySelector('.phase-rail').scrollIntoView({ block: 'center', behavior: 'instant' })
    );
    await p3
      .waitForFunction(
        () => {
          const step = document.querySelector('.phase-rail li.is-phase');
          return step && new DOMMatrix(getComputedStyle(step, '::before').transform).a > 1;
        },
        null,
        { timeout: 8000 }
      )
      .catch(() => {});
    const phase = await p3.evaluate(() => ({
      phases: document.querySelectorAll('.phase-rail li.phase').length,
      lit: document.querySelectorAll('.phase-rail li.is-phase').length,
      nodeScale: (() => {
        const li = document.querySelector('.phase-rail li.is-phase');
        return li ? getComputedStyle(li, '::before').transform : null;
      })()
    }));
    check(
      'L-01',
      'the lifecycle rail marks all five phases as steps',
      phase.phases === 5,
      phase.phases
    );
    check('L-01', 'exactly one phase is lit', phase.lit === 1, phase.lit);
    check(
      'L-01',
      'the lit phase node is scaled up (not just recoloured)',
      phase.nodeScale && phase.nodeScale !== 'none' && !/matrix\(1, 0, 0, 1/.test(phase.nodeScale),
      phase.nodeScale
    );
    // OWNER 2026-11-10: the light must TRAVEL to the next phase, not teleport.
    const cursorAt = () =>
      p3.evaluate(() => {
        const c = document.querySelector('.phase-rail .phase-cursor');
        if (!c) return null;
        return {
          transform: getComputedStyle(c).transform,
          transition: getComputedStyle(c).transitionProperty
        };
      });
    const cur1 = await cursorAt();
    await p3
      .waitForFunction(
        previous => {
          const cursor = document.querySelector('.phase-cursor');
          return cursor && getComputedStyle(cursor).transform !== previous;
        },
        cur1 && cur1.transform,
        { timeout: 8000 }
      )
      .catch(() => {});
    const cur2 = await cursorAt();
    check('L-01', 'a travelling phase cursor exists', !!cur1, cur1);
    check(
      'L-01',
      'the phase light travels (the cursor transform changes between steps)',
      !!cur1 && !!cur2 && cur1.transform !== cur2.transform,
      { before: cur1 && cur1.transform, after: cur2 && cur2.transform }
    );
    check(
      'L-01',
      'the cursor animates its transform rather than jumping',
      !!cur1 && /transform/.test(cur1.transition || ''),
      cur1 && cur1.transition
    );

    await p3.evaluate(() =>
      document.querySelector('.audience').scrollIntoView({ block: 'center' })
    );
    await p3.waitForTimeout(3000);
    const role = p3.locator('.role-btn').first();
    const before = await p3.locator('#builtfor').boundingBox();
    await role.hover();
    await p3.waitForTimeout(350);
    check(
      'L-02',
      'hover explains the selected role',
      await p3.locator('#role-gc-detail').isVisible()
    );
    const after = await p3.locator('#builtfor').boundingBox();
    check('L-07', 'hover keeps the section stable', before.height === after.height);
    await p3.mouse.move(1, 1);
    check(
      'L-09',
      'leaving restores the compact state',
      !(await p3.locator('#role-gc-detail').isVisible())
    );

    await p3.evaluate(() => document.getElementById('features').scrollIntoView());
    const bento = await p3.evaluate(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 70; i++) {
        const c = document.querySelector('.bento .fcard.bento-in');
        if (c) {
          const cs = getComputedStyle(c);
          return { name: cs.animationName, dur: cs.animationDuration, id: c.id };
        }
        await wait(100);
      }
      return null;
    });
    check(
      'L-03',
      'a card moving into a bento slot runs the push-forward animation',
      !!bento && bento.name === 'bento-push',
      JSON.stringify(bento)
    );
    // OWNER 2026-11-10: the swap is deliberately slower and softer now
    // (600ms), so the ceiling moved from 500ms to 800ms - still a settle, not
    // a snap, and never an infinite animation.
    check(
      'L-03',
      'the push settles within 0.8s (a glide, not a snap)',
      !!bento && parseFloat(bento.dur) <= 0.8,
      bento && bento.dur
    );
    // T-22 CI repair 2026-11-12: the reveal observer only adds .rv-in to a
    // card once 12% of it is on screen. The motion pass had scrolled to the
    // phase rail, which can leave the 4th (wide) bento slot below the fold in
    // CI, so that card legitimately stayed at opacity 0 forever. Bring the
    // bento itself into view first; the assertion is about a swap leaving a
    // hole, not about off-screen reveal state.
    await p3.evaluate(() => document.querySelector('.bento').scrollIntoView({ block: 'center' }));
    await p3.waitForTimeout(500);
    // Wait for the bento to settle (every slot back to full opacity) before
    // asserting no card is transparent - a swap is mid-flight for ~600ms.
    // T-22 CI repair 2026-11-12: the settle poll used to RETURN, then a
    // SEPARATE evaluate read the slots. The rotation can swap a card in the
    // gap between the two calls, so CI read opacity 0 on a card that had just
    // entered (local runs read 0.990778 and passed). The snapshot now comes
    // from the same tick that saw the settled state, so an in-flight swap can
    // never be mistaken for a hole.
    const slots = await p3.evaluate(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const read = () =>
        Array.prototype.map.call(document.querySelectorAll('.bento-slot > .fcard'), c => ({
          id: c.id,
          opacity: getComputedStyle(c).opacity,
          bg: getComputedStyle(c).backgroundColor
        }));
      let last = [];
      for (let i = 0; i < 60; i++) {
        last = read();
        if (last.length === 4 && last.every(s => parseFloat(s.opacity) >= 0.95)) {
          return last;
        }
        await wait(100);
      }
      return last;
    });
    check(
      'L-03',
      'all four bento slots hold a card after a swap',
      slots.length === 4,
      slots.length
    );
    check(
      'L-04',
      'no bento card is left transparent (the tile never becomes a hole)',
      slots.every(s => parseFloat(s.opacity) >= 0.95 && !/rgba\([^)]*,\s*0(\.\d+)?\)/.test(s.bg)),
      JSON.stringify(slots.map(s => [s.id, s.opacity]))
    );
    // Post-release polish: the 5s rotation used to change the bento height
    // whenever a card with longer or shorter copy swapped in, shifting the
    // whole page below. Slot heights are now locked to the tallest card at the
    // current width; one swap must leave offsetHeight unchanged.
    const bentoStable = await p3.evaluate(async () => {
      const wait = ms => new Promise(r => setTimeout(r, ms));
      const h = () => ({
        bento: document.querySelector('.bento').offsetHeight,
        sec: document.getElementById('features').offsetHeight,
        ids: Array.prototype.map
          .call(document.querySelectorAll('.bento-slot > .fcard'), c => c.id)
          .join(',')
      });
      const before = h();
      let changed = null;
      for (let i = 0; i < 70; i++) {
        await wait(100);
        const now = h();
        if (now.ids !== before.ids) {
          changed = now;
          break;
        }
      }
      return { before, changed, after: h() };
    });
    check(
      'L-03',
      'the bento rotation keeps the section height stable (no layout shift)',
      !!bentoStable.changed &&
        bentoStable.after.bento === bentoStable.before.bento &&
        bentoStable.after.sec === bentoStable.before.sec,
      JSON.stringify(bentoStable)
    );

    const gold = await p3.evaluate(() => {
      const b = document.querySelector('.btn-gold');
      return b
        ? { shadow: getComputedStyle(b).boxShadow, border: getComputedStyle(b).borderTopColor }
        : null;
    });
    check(
      'L-05',
      'the gold CTA has no white inset rim (not a sticker on the page)',
      !!gold && !/inset/.test(gold.shadow),
      gold && gold.shadow
    );

    // UX-2026-11-19 C1 (re-baselined): the gold light that tracked the seam's
    // scroll position is retired. The seam is now a wave with a thin cream
    // stroke, drifting on transform only, independent of scrolling - so the
    // contract this check holds is the NEW one: the wave and the stroke are
    // drawn, and the seam is given no --page-progress at all. The motion
    // itself is proven in tools/qa-landing-motion.cjs (S2-S7).
    const seam = await p3.evaluate(async () => {
      const s = document.querySelector('.band-seam');
      if (!s) {
        return null;
      }
      s.scrollIntoView({ block: 'center' });
      await new Promise(r => setTimeout(r, 450));
      const b = getComputedStyle(s, '::before');
      const a = getComputedStyle(s, '::after');
      return {
        progress: s.style.getPropertyValue('--page-progress'),
        edge: b.maskImage || b.webkitMaskImage || '',
        line: a.maskImage || a.webkitMaskImage || '',
        anim: b.animationName
      };
    });
    check(
      'L-08',
      'the seam is a drawn wave and a cream stroke, with no scroll coupling',
      !!seam &&
        !seam.progress &&
        /url\(/.test(String(seam.edge)) &&
        /url\(/.test(String(seam.line)) &&
        /seam-drift/.test(seam.anim),
      seam
    );

    await p3.evaluate(() => window.scrollTo(0, 0));
    await p3.waitForTimeout(300);
    // Reveal exit: scroll past a revealed head, then back up and confirm the
    // exit class really ran (the old build snapped it away).
    await p3.evaluate(() => document.getElementById('how').scrollIntoView());
    await p3.waitForTimeout(1000);
    await p3.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await p3.waitForTimeout(1000);
    const out = await p3.evaluate(() => {
      const el = document.querySelector('.rv.rv-out');
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { opacity: cs.opacity, transform: cs.transform };
    });
    check('L-06', 'elements leaving upward carry the exit class', !!out, JSON.stringify(out));
    check(
      'L-06',
      'the exit is a fade with an upward move, not a snap',
      !!out && parseFloat(out.opacity) < 0.5 && out.transform !== 'none',
      JSON.stringify(out)
    );

    check(
      'L-00',
      'no uncaught page errors during the motion pass',
      errs.length === 0,
      errs.join(' | ')
    );
    await c3.close();

    // OWNER 2026-11-10: the landing page must also hold up at 390px. Check
    // that nothing pushes the page sideways and that the key blocks render.
    const { ctx: c4, page: p4 } = await newPage(browser, {
      viewport: { width: 390, height: 844 }
    });
    const merrs = [];
    p4.on('pageerror', e => merrs.push(String(e)));
    await p4.goto(BASE + '/index.html', { waitUntil: 'load' });
    await p4.waitForTimeout(900);
    const mobile = await p4.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      const over = [...document.querySelectorAll('body *')]
        .filter(el => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && (r.right > vw + 2 || r.left < -2);
        })
        .slice(0, 5)
        .map(el => (el.className && String(el.className).slice(0, 40)) || el.tagName);
      const cta = document.querySelector('.hero .btn-gold, .btn-gold.btn-lg');
      const cr = cta && cta.getBoundingClientRect();
      const phases = [...document.querySelectorAll('.phase-rail > li')];
      return {
        vw,
        scrollW: document.documentElement.scrollWidth,
        overflow: over,
        ctaVisible: !!cr && cr.width > 80 && cr.right <= vw + 2,
        phases: phases.length,
        phaseWidths: phases.map(li => Math.round(li.getBoundingClientRect().width))
      };
    });
    check(
      'M-01',
      'no element pushes the landing page sideways at 390',
      mobile.scrollW <= mobile.vw + 1,
      mobile
    );
    check(
      'M-02',
      'the hero call to action fits inside the 390 viewport',
      mobile.ctaVisible === true,
      mobile.ctaVisible
    );
    check(
      'M-03',
      'all five phase steps render with a real width at 390',
      mobile.phases === 5 && mobile.phaseWidths.every(w => w > 0),
      mobile.phaseWidths
    );
    check(
      'M-00',
      'no uncaught page errors on the mobile pass',
      merrs.length === 0,
      merrs.join(' | ')
    );
    await c4.close();

    // Regional workspace screenshots: only a confirmed Jamaican answer from
    // /api/landing-region swaps the international project to the Kingston
    // Bank Renovation variants; intl and failed answers keep Riverside.
    async function regionPass(region, label, id) {
      const rctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const rpage = await rctx.newPage();
      await rpage.route('**/api/landing-region', route => {
        if (region === 'fail') {
          return route.fulfill({ status: 500, body: 'nope' });
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ region })
        });
      });
      await rpage.goto(BASE + '/index.html', { waitUntil: 'load' });
      await rpage.waitForTimeout(900);
      const state = await rpage.evaluate(() => {
        const hero = document.querySelector('.dashboard-preview img');
        const source = document.querySelector('.dashboard-preview source');
        const tour = [...document.querySelectorAll('.tour-views img')];
        return {
          heroSrc: hero ? hero.getAttribute('src') : '',
          sourceSrcset: source ? source.getAttribute('srcset') : '',
          tourSrcs: tour.map(i => i.getAttribute('src')),
          caption:
            (document.querySelector('.dashboard-preview figcaption') || {}).textContent || '',
          intro: (document.querySelector('#workspace p') || {}).textContent || '',
          example: (document.getElementById('region-example') || {}).textContent || ''
        };
      });
      const imgs = state.tourSrcs.concat(state.heroSrc);
      if (region === 'jm') {
        check(
          id,
          label + ': confirmed JM swaps every screenshot and the project name',
          imgs.every(s => /-jm\.webp$/.test(s)) &&
            /workspace-phone-jm\.webp/.test(state.sourceSrcset) &&
            /Kingston Bank Renovation/.test(state.caption) &&
            /Kingston Bank Renovation/.test(state.intro) &&
            /J\$/.test(state.example),
          JSON.stringify({ hero: state.heroSrc, source: state.sourceSrcset, n: imgs.length })
        );
      } else {
        check(
          id,
          label + ': ' + region + ' keeps the international screenshots',
          imgs.every(s => /^images\/workspace-(dash|gantt|kan|risk|wbs|ai)\.webp$/.test(s)) &&
            !/-jm\.webp/.test(state.sourceSrcset) &&
            /Riverside Bank Renovation/.test(state.caption) &&
            /Riverside Bank Renovation/.test(state.intro) &&
            !/J\$/.test(state.example),
          JSON.stringify({ hero: state.heroSrc, source: state.sourceSrcset, n: imgs.length })
        );
      }
      await rctx.close();
    }
    await regionPass('jm', 'R-01', 'R-01');
    await regionPass('intl', 'R-02', 'R-02');
    await regionPass('fail', 'R-03', 'R-03');
  }

  await browser.close();
  const failed = results.filter(r => !r.ok);
  console.log(
    '\n' +
      (results.length - failed.length) +
      '/' +
      results.length +
      ' passed' +
      (failed.length ? '   FAILED: ' + [...new Set(failed.map(f => f.id))].join(', ') : '')
  );
  process.exit(failed.length ? 1 : 0);
})().catch(e => {
  console.error(e);
  process.exit(2);
});
