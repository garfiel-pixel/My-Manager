// Launcher paging and layout regression checks. Run beside qa-card-parity.cjs.
'use strict';
const { chromium } = require('playwright');
const BASE = process.env.QA_BASE || 'http://127.0.0.1:8765';

function check(id, label, ok) {
  if (!ok) {
    throw new Error(id + ' ' + label);
  }
  console.log('PASS', id, label);
}

async function checkPortfolio(page) {
  await page.evaluate(() => {
    const projects = Array.from({ length: 10 }, (_, i) => ({
      id: 'lot-' + i,
      title: 'Lot ' + (10 - i),
      status: i < 6 ? 'active' : 'planning'
    }));
    localStorage.setItem('mmgr_admin_projects', JSON.stringify(projects));
    window.renderCards();
  });
  await page.click('#pg-next');
  await page.selectOption('#project-filter', 'active');
  const visible = page.locator('#grid .pcard:visible');
  check('P-13', 'filtering resets to page one', (await page.innerText('#pg-count')) === '1 of 2');
  await page.click('#pg-next');
  check('P-13', 'next uses the filtered cards', (await visible.count()) === 2);
  await page.selectOption('#project-sort', 'az');
  check('P-14', 'names sort numerically', (await visible.first().innerText()).includes('Lot 5'));
  await page.click('#project-tools [value=list]');
  check('P-14', 'list keeps pagination', (await visible.count()) === 4);
  await page.selectOption('#project-filter', 'completed');
  await page.click('.project-none button');
  check('P-15', 'clearing restores every page', (await page.innerText('#pg-count')) === '1 of 3');
}

async function run() {
  const browser = await chromium.launch({ channel: process.env.QA_CHANNEL || 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(BASE + '/app.html');
    await checkPortfolio(page);
    await page.reload();
    await page.waitForSelector('#grid.project-list');
    check(
      'P-16',
      'list preference survives reload',
      (await page.getByRole('button', { name: 'List', exact: true, pressed: true }).count()) === 1
    );
  } finally {
    await browser.close();
  }
}
run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
