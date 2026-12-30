// First-paint, responsive layout and offline-friendly local assets for the
// dashboard-first hero. The original globe is retired.
'use strict';
const path = require('path');
const os = require('os');
const fs = require('fs');
const { spawn } = require('child_process');
const PORT = 8765;
const BASE = process.env.BASE || 'http://127.0.0.1:' + PORT;
const ROOT = path.resolve(__dirname, '..');
const log = s => process.stdout.write('[product-tour] ' + s + '\n');
const delay = ms => new Promise(r => setTimeout(r, ms));
let passed = 0,
  failed = 0;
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
        JSON.stringify(detail === undefined ? null : detail).slice(0, 400)
    );
  }
};
function resolvePlaywright() {
  try {
    return require('playwright');
  } catch (e) {}
  const roots = [
    path.join(os.homedir(), 'AppData', 'Local', 'npm-cache', '_npx'),
    path.join(os.homedir(), '.npm', '_npx')
  ];
  for (const root of roots) {
    if (!fs.existsSync(root)) {
      continue;
    }
    for (const dir of fs.readdirSync(root)) {
      const p = path.join(root, dir, 'node_modules', 'playwright');
      if (fs.existsSync(path.join(p, 'index.js'))) {
        return require(p);
      }
    }
  }
  throw new Error('playwright not found - npm i -D playwright');
}
// Playwright demands an ABSOLUTE executablePath; chrome-launcher may hand
// back a bare command name on Unix - locate it like the sibling batteries.
function absolutizeChrome(p) {
  if (!p) {
    return undefined;
  }
  if (path.isAbsolute(p)) {
    return fs.existsSync(p) ? p : undefined;
  }
  const finder = os.platform() === 'win32' ? 'where' : 'command -v';
  try {
    const out = require('child_process')
      .execSync(finder + ' ' + JSON.stringify(p), { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
      .split(/\r?\n/)[0];
    if (out && fs.existsSync(out)) {
      return out;
    }
  } catch (e) {}
  return undefined;
}
// Owner hard gate 7: no emoji on any served surface. The exact scan the
// other marketing gates run, over the files this directive touched.
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{1F1E6}-\u{1F1FF}]/u;
(async () => {
  if (!process.env.BASE) {
    let srv = null;
    try {
      const h = await fetch(BASE + '/index.html');
      if (!h.ok) {
        throw 0;
      }
    } catch (e) {
      log('starting serve.cjs for this run');
      srv = spawn(process.execPath, ['serve.cjs'], { cwd: ROOT, stdio: 'ignore' });
      for (let i = 0; i < 30; i++) {
        await delay(1000);
        try {
          const h = await fetch(BASE + '/index.html');
          if (h.ok) {
            break;
          }
        } catch (e) {}
      }
    }
    global.__srv = srv;
  }
  const pw = resolvePlaywright();
  let executablePath;
  try {
    executablePath =
      require(path.join(ROOT, 'tools', 'chrome-launcher.cjs')).chromePath || undefined;
  } catch (e) {}
  executablePath = absolutizeChrome(executablePath);
  const browser = await pw.chromium.launch({
    headless: true,
    executablePath,
    args: ['--disk-cache-size=0']
  });

  check(
    'no emoji in public markup',
    !EMOJI.test(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'))
  );
  for (const width of [1440, 768, 390, 320]) {
    const ctx = await browser.newContext({
      viewport: { width, height: 900 },
      reducedMotion: width < 800 ? 'reduce' : 'no-preference',
      serviceWorkers: 'block'
    });
    const page = await ctx.newPage();
    const errors = [];
    const globe = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => {
      if (/marketing-globe|hero-globe/.test(r.url())) {
        globe.push(r.url());
      }
    });
    page.on('console', m => {
      if (m.type() === 'error' && !/favicon/.test(m.text())) {
        errors.push(m.text());
      }
    });
    await page.goto(BASE + '/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    const image = page.locator('.dashboard-preview img');
    const before = await image.boundingBox();
    await image.evaluate(i => i.decode());
    await page.waitForLoadState('load');
    const after = await image.boundingBox();
    check(
      width + ' dashboard visible above fold and layout stable',
      before &&
        after &&
        after.y < 900 &&
        after.width > width * 0.55 &&
        Math.abs(before.height - after.height) < 2,
      { before, after }
    );
    const src = await image.evaluate(i => i.currentSrc);
    check(
      width + ' responsive source',
      src.endsWith(width <= 600 ? 'workspace-phone.webp' : 'workspace-dash.webp'),
      src
    );
    check(
      width + ' no horizontal overflow',
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
    );
    check(
      width + ' one dashboard in the hero and no globe',
      !globe.length &&
        (await page.locator('.hero img').count()) === 1 &&
        !(await page.locator('#hero-globe').count()),
      globe
    );
    const consent = page.getByText('Necessary only', { exact: true }).first();
    if (await consent.isVisible()) {
      await consent.click();
    }
    const choices = page.locator('.tour-choices button');
    for (const i of [1, 2, 3, 4, 0]) {
      const button = choices.nth(i);
      await button.focus();
      await button.press('Enter');
      await page
        .locator('.tour-views img')
        .nth(i)
        .evaluate(img => img.decode());
      const aligned = await page
        .locator('.tour-views')
        .evaluate(
          (v, j) =>
            Math.abs(
              v.children[j].getBoundingClientRect().left -
                v.getBoundingClientRect().left -
                v.clientLeft
            ) < 1,
          i
        );
      check(
        width + ' keyboard selection ' + i,
        aligned && (await button.getAttribute('aria-pressed')) === 'true'
      );
    }
    check(width + ' no runtime errors', errors.length === 0, errors);
    await ctx.close();
  }
  await browser.close();
  if (global.__srv) {
    try {
      global.__srv.kill();
    } catch (e) {}
  }
  log(passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch(e => {
  log('HARNESS ERROR ' + String(e && e.message).slice(0, 300));
  process.exit(1);
});
