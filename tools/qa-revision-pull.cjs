const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const base = process.env.QA_BASE || 'http://127.0.0.1:8765';
(async () => {
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROME_PATH || (process.env.CI ? '/usr/bin/google-chrome' : undefined),
    args: ['--no-sandbox']
  });
  try {
    let revision = 2,
      offline = true;
    const pages = [];
    await openSessions(browser, pages, {
      get revision() {
        return revision;
      },
      get offline() {
        return offline;
      }
    });
    const read = p =>
      p.evaluate(() => [
        window.MMGR.State.getLiveState().revision,
        window.MMGR.State.getLiveState().tasks[0]?.name,
        JSON.parse(localStorage['mmgr_state_demo-project']).revision,
        window.MMGR.Cloud._pushState().pending
      ]);
    const check = async n => {
      for (const p of pages) {
        assert.deepEqual(await read(p), [n, 'Approved ' + n, n, false]);
      }
    };
    const tick = () =>
      Promise.all(pages.map(p => p.evaluate(() => window.MMGR.Cloud._syncPollTick())));
    offline = false;
    await tick();
    await check(2);
    await Promise.all(pages.map(p => p.evaluate(() => window.MMGR.Render.showSection('wbs'))));
    revision = 3;
    offline = true;
    await tick();
    await check(2);
    offline = false;
    await Promise.all(pages.map(p => p.evaluate(() => window.dispatchEvent(new Event('online')))));
    await Promise.all(
      pages.map(p =>
        p.waitForFunction(() => window.MMGR.State.getLiveState().revision === 3, null, {
          timeout: 5000
        })
      )
    );
    await check(3);
    revision = 4;
    await Promise.all(
      pages.map(p =>
        p.evaluate(() =>
          document.dispatchEvent(new CustomEvent('mmgr:rev-changed', { detail: { revision: 4 } }))
        )
      )
    );
    await Promise.all(
      pages.map(p =>
        p.waitForFunction(() => window.MMGR.State.getLiveState().revision === 4, null, {
          timeout: 5000
        })
      )
    );
    await check(4);
    for (const p of pages) {
      const label = p.locator('#wbs-body .wbs-name').first();
      await label.waitFor({ state: 'visible' });
      assert.equal(await label.textContent(), 'Approved 4');
    }
    await testRecovery(pages, tick, check, read, n => (revision = n));
    console.log('Revision pull PASS');
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});

async function testRecovery(pages, tick, check, read, setRevision) {
  // Emulate a delayed copy left by a previous launch. It must not win
  // merely because IndexedDB returns after the launcher has painted.
  await pages[0].evaluate(async () => {
    const S = window.MMGR.State;
    S.journalPut({
      ...S.getLiveState(),
      revision: 1,
      tasks: [{ id: 't', name: 'stale journal' }]
    });
    const record = await S.journalGet();
    if (!record || JSON.parse(record.json).revision !== 1) {
      throw Error('Journal fixture not persisted');
    }
  });
  setRevision(2);
  await tick();
  await check(4);
  await Promise.all(pages.map(p => p.reload()));
  await Promise.all(
    pages.map(p => p.waitForFunction(() => window.MMGR?.State?.getLiveState()?.tasks?.length))
  );
  await check(4);
  assert.equal(await pages[0].evaluate(() => window.MMGR.State.restoreFromJournal()), false);
  await check(4);
  setRevision(5);
  const delayed = pages[0];
  let release, seen;
  const gate = new Promise(r => (release = r));
  const started = new Promise(r => (seen = r));
  await delayed.route(
    '**/load',
    async route => {
      seen();
      await gate;
      await route.fallback();
    },
    { times: 1 }
  );
  const pending = delayed.evaluate(() => window.MMGR.Cloud._syncPollTick(true));
  await Promise.race([
    started,
    new Promise((_, reject) => setTimeout(() => reject(Error('Missing load')), 6000))
  ]);
  await pages[0].evaluate(() => {
    window.MMGR.Cloud.setCode('fixture');
    window.MMGR.State.getLiveState().tasks[0].name = 'Offline edit';
    window.MMGR.Cloud._markPendingSync();
  });
  release();
  await pending;
  await tick();
  assert.equal((await read(pages[0]))[0], 4);
  assert.notEqual(await pages[0].evaluate(() => window.MMGR.Cloud._lastSeen()), 'stamp5');
  assert.equal((await read(pages[0]))[1], 'Offline edit');
}

async function openSessions(browser, pages, network) {
  for (const role of ['owner', 'manager', 'client', 'contractor']) {
    const page = await browser.newPage({
      serviceWorkers: 'block',
      viewport: role === 'owner' ? { width: 1280, height: 810 } : { width: 390, height: 844 }
    });
    pages.push(page);
    await page.addInitScript(role => {
      localStorage['mmgr_unlocked_demo-project'] = '1';
      localStorage.mmgr_first_project_tour_v1 = '1';
      if (role !== 'owner') {
        sessionStorage['mmgr_cloud_escope_demo-project'] = JSON.stringify({
          role: role === 'client' ? 'client' : 'team',
          sections: ['wbs'],
          teamRole: role
        });
      }
    }, role);
    await page.route('**/api/cloud/projects/*/*', async route => {
      const revision = network.revision;
      const path = new URL(route.request().url()).pathname;
      if (network.offline) {
        return route.abort();
      }
      if (path.endsWith('/meta')) {
        return route.fulfill({
          json: { ok: true, updatedAt: 'stamp' + revision, hasSnapshot: true }
        });
      }
      if (path.endsWith('/load')) {
        return route.fulfill({
          json: {
            ok: true,
            savedAt: 'stamp' + revision,
            revision,
            state: {
              ...(role === 'owner' ? { revision } : {}),
              tasks: [{ id: 't', name: 'Approved ' + revision, status: 'Done', pct: 100 }],
              fieldTs: { tasks: '2020-01-01' }
            }
          }
        });
      }
      return route.fulfill({ status: 403, json: { ok: false } });
    });
    await page.goto(base + '/project.html?id=demo-project#dash');
    await page.waitForFunction(() => window.MMGR?.Cloud?._syncPollTick);
    await page.evaluate(role => {
      const { Cloud, State } = window.MMGR;
      if (role === 'owner') {
        Cloud.setCode('fixture');
      }
      Object.assign(State.getLiveState(), {
        revision: 1,
        tasks: [{ id: 't', name: 'old' }],
        fieldTs: { tasks: '2099-01-01' }
      });
      localStorage[State.getProjectKey()] = JSON.stringify(State.getLiveState());
    }, role);
  }
}
