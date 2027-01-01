const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROME_PATH || (process.env.CI ? '/usr/bin/google-chrome' : undefined),
    args: ['--no-sandbox']
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 945, height: 842 },
      serviceWorkers: 'block'
    });
    page.on('pageerror', e => console.error('ERROR', e.message));
    await page.addInitScript(() => {
      localStorage.mmgr_unlocked_demo = '1';
      localStorage['mmgr_unlocked_demo-project'] = '1';
      localStorage.mmgr_first_project_tour_v1 = '1';
    });
    await page.goto(
      (process.env.QA_BASE || 'http://127.0.0.1:8765') + '/project.html?id=demo-project#kan'
    );
    await page.waitForFunction(
      () => window.MMGR?.Cloud?.autoSaveToCloud && document.querySelector('.panel.active')
    );
    await page.waitForTimeout(1200);
    await page.evaluate(() => window.MMGR.Render.showSection('dash'));
    console.log('nav', page.url());
    await page.reload();
    await page.waitForTimeout(1500);
    assert.equal(
      'panel-dash',
      await page.evaluate(() => document.querySelector('.panel.active').id)
    );
    const result = await page.evaluate(async () => {
      const C = window.MMGR.Cloud,
        S = window.MMGR.State;
      C.setCode('test-fixture');
      let rev = 12,
        bodies = [],
        release;
      const barrier = new Promise(r => {
        release = r;
      });
      const old = window.fetch;
      let conflict = false;
      window.fetch = async (url, opts) => {
        if (!String(url).endsWith('/save')) {
          return old(url, opts);
        }
        if (bodies.length > 5) {
          throw new Error('extra save');
        }
        const b = JSON.parse(opts.body);
        bodies.push([b.baseRevision, b.state.projectName]);
        if (bodies.length === 1) {
          await barrier;
        }
        return conflict
          ? Response.json({ code: 'stale_revision', ok: false }, { status: 409 })
          : Response.json({ ok: true, revision: ++rev, savedAt: new Date().toISOString() });
      };
      const state = S.getLiveState();
      state.revision = rev;
      state.projectName = 'First';
      C._markPendingSync();
      const req = C.autoSaveToCloud();
      state.projectName = 'Second';
      C._markPendingSync();
      release();
      await req;
      const synced = C._pushState();
      conflict = true;
      state.projectName = 'Keep local';
      C._markPendingSync();
      await C.autoSaveToCloud();
      return { bodies, synced, failed: C._pushState(), name: S.getLiveState().projectName };
    });
    assert.equal(result.name, 'Keep local');
    assert.deepEqual(result.bodies, [
      [12, 'First'],
      [13, 'Second'],
      [14, 'Keep local']
    ]);
    assert.equal(result.failed.failed, true);
    await verifyRecovery(page);

    await page.evaluate(() => document.querySelector('[data-action=openDrw]').click());
    await page.waitForTimeout(500);
    await page.evaluate(() => document.querySelector('.settings-index [data-jump=help]')?.click());
    await page.waitForTimeout(600);
    assert.equal(await page.locator('#drw').evaluate(el => el.getBoundingClientRect().bottom), 842);
    await verifyMaintenance(page);
    await checkScheduleOnlyDemo(browser);
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});

async function verifyRecovery(page) {
  const recovery = await page.evaluate(async () => {
    const C = window.MMGR.Cloud,
      S = window.MMGR.State,
      state = S.getLiveState();
    const logs = [],
      bases = [];
    let remote = { ...state, revision: 15 };
    window.MMGR.reportHandled = (_, action) => logs.push(action);
    window.fetch = async (url, options) => {
      if (String(url).endsWith('/load')) {
        return Response.json({ ok: true, state: remote });
      }
      if (!String(url).endsWith('/save')) {
        throw new Error('Unexpected request');
      }
      const body = JSON.parse(options.body);
      bases.push(body.baseRevision);
      if (body.baseRevision !== remote.revision) {
        return Response.json(
          { code: 'stale_revision', revision: remote.revision },
          { status: 409 }
        );
      }
      remote = { ...body.state, revision: remote.revision + 1 };
      return Response.json({ ok: true, revision: remote.revision });
    };
    const matched = await C.autoSaveToCloud();
    remote.revision++;
    state.projectName = 'Edited locally';
    C._markPendingSync();
    const rebased = await C.autoSaveToCloud();
    remote = { ...remote, revision: 18, projectName: 'Changed elsewhere' };
    state.projectName = 'Only local';
    C._markPendingSync();
    await C.autoSaveToCloud();
    return {
      matched,
      rebased,
      bases,
      logs,
      local: state.projectName,
      cloud: remote.projectName,
      failed: C._pushState().failed
    };
  });
  assert.deepEqual(recovery, {
    matched: true,
    rebased: true,
    bases: [14, 15, 16, 17],
    logs: Array(3).fill('project-sync'),
    local: 'Only local',
    cloud: 'Changed elsewhere',
    failed: true
  });
}

async function verifyMaintenance(page) {
  const downloads = [];
  page.on('download', item => downloads.push(item.suggestedFilename()));
  const tasks = await page.evaluate(() => {
    const { State, Kanban, Tasks } = window.MMGR;
    const state = State.getLiveState();
    state.tasks = [
      { id: 'parent', level: 0, status: 'todo' },
      { id: 'child', level: 1, status: 'completed' },
      { id: 'nested', level: 2, status: 'todo' },
      { id: 'next', level: 0, status: 'todo' }
    ];
    Tasks.updTaskField('parent', 'status', 'completed', 'change');
    const before = state.tasks[0].status;
    const blocked = Kanban.moveTo(state, 'parent', 'completed').changed;
    state.tasks[2].status = 'completed';
    const allowed = Kanban.moveTo(state, 'parent', 'completed').changed;
    return { before, blocked, allowed };
  });
  assert.deepEqual(tasks, { before: 'todo', blocked: false, allowed: true });
  const saves = await page.evaluate(async () => {
    const { Cloud, AppBackup } = window.MMGR;
    const calls = [];
    Cloud._activeCredential = () => true;
    Cloud.autoSaveToCloud = opts => calls.push(!!opts?.keepalive);
    AppBackup.scheduleCloudAutoSave();
    AppBackup.scheduleCloudAutoSave();
    await new Promise(resolve => setTimeout(resolve, 10500));
    AppBackup.scheduleCloudAutoSave();
    window.dispatchEvent(new Event('pagehide'));
    return calls;
  });
  assert.deepEqual(saves, [false, true]);
  let uploads = 0;
  await page.route('https://www.googleapis.com/**', route => {
    const upload = route.request().url().includes('/upload/');
    if (upload && route.request().method() !== 'OPTIONS') {
      uploads++;
    }
    return route.fulfill({ json: upload ? { id: 'test' } : { files: [] } });
  });
  await page.evaluate(() => {
    localStorage.mmgr_drive_auto = '15';
    localStorage.mmgr_drive_last = '2020-01-01T00:00:00.000Z';
    sessionStorage.mmgr_drive_token = 'fake';
    sessionStorage.mmgr_drive_token_exp = String(Date.now() + 300000);
  });
  await page.reload();
  await page.waitForFunction(() => !localStorage.mmgr_drive_last.startsWith('2020'), null, {
    timeout: 6000
  });
  await page.reload();
  await page.waitForTimeout(750);
  assert.equal(uploads, 1);
  assert.deepEqual(downloads, []);
  const manual = page.waitForEvent('download', { timeout: 5000 });
  await page.evaluate(() => window.MMGR.AppExport.saveProjectFile());
  assert.match((await manual).suggestedFilename(), /[.]json$/);
}

async function checkScheduleOnlyDemo(browser) {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const base = process.env.QA_BASE || 'http://127.0.0.1:8765';
  await page.goto(base + '/app.html');
  await page.addScriptTag({ url: base + '/demo-data.js' });
  await page.evaluate(() => {
    localStorage['mmgr_state_demo-filled'] = JSON.stringify(window.MMGR_DEMO_FILLED);
    localStorage['mmgr_unlocked_demo-filled'] = '1';
    localStorage.mmgr_first_project_tour_v1 = '1';
  });
  await page.goto(base + '/project.html?id=demo-filled#dash');
  await page.waitForFunction(() =>
    document.getElementById('baseline-narrative-body')?.textContent.includes('slipped')
  );
  assert.equal(await page.locator('#dw-base').textContent(), 'n/a');
  assert.equal(await page.locator('#base-var-cost').textContent(), 'n/a');
  assert.match(
    await page.locator('#baseline-narrative-body').textContent(),
    /Project Closeout and Handover \(\+91d\)/
  );
  assert.match(await page.locator('#base-var-body').textContent(), /Project Closeout and Handover/);
  await page.close();
}
