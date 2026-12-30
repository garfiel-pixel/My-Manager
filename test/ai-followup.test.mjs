import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function assistant() {
  const state = {
    ui: { aiActiveChat: 'one' },
    aiChats: [],
    tasks: [{ id: 't', endDate: '2027-02-02', name: 'Roof inspection', assignee: 'Nia' }]
  };
  const sandbox = {
    console,
    setInterval() {
      return 1;
    },
    setTimeout() {
      return 1;
    },
    addEventListener() {},
    document: {
      querySelectorAll() {
        return [];
      },
      addEventListener() {},
      querySelector() {
        return null;
      },
      getElementById() {
        return null;
      }
    },
    MMGR: {
      State: { getState: () => state },
      Utils: { todayStr: () => '2027-02-03', $: () => null },
      Cloud: {},
      App: {}
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const file of ['mmgr-agenda', 'mmgr-ai']) {
    vm.runInContext(
      readFileSync(new URL('../js/' + file + '.js', import.meta.url), 'utf8'),
      sandbox,
      { filename: file }
    );
  }
  const ask = async q => (await sandbox.MMGR.AiWin.submit(q, '', { tier: 'local' })).text;
  return { ask, state, cloud: sandbox.MMGR.Cloud, app: sandbox.MMGR.App, ai: sandbox.MMGR.AiWin };
}

test('local follow-ups use the active chat and respect section access', async () => {
  const { ask, state, cloud } = assistant();
  state.aiChats.push({
    id: 'one',
    messages: [{ role: 'bot', text: 'Would you like me to show your agenda?' }]
  });
  assert.match(await ask('yes'), /Overdue .*Roof inspection .*Nia/);
  assert.match(await ask('no thanks'), /Nothing was changed/);
  state.aiChats[0].messages[0].text =
    'Would you like me to point you toward the meeting notes or another section?';
  assert.match(await ask('Yes, please.'), /Open Meetings/);
  cloud.getEScope = () => ({ sections: ['agenda'] });
  assert.match(await ask('sure'), /outside your current project access/);
  assert.doesNotMatch(await ask('What should I focus on today?'), /Roof inspection/);
  state.aiChats = [];
  assert.match(await ask('yes'), /Which part/);
});

test('inactive offers, errors, disabled AI and view-only projects cannot authorize a follow-up', async () => {
  const { ask, state, app, ai } = assistant();
  state.aiChats = [{ id: 'other', messages: [{ role: 'bot', text: 'Show agenda?' }] }];
  assert.match(await ask('yes'), /Which part/);
  state.aiChats[0].id = 'one';
  state.aiChats[0].messages[0].error = true;
  assert.match(await ask('yes'), /Which part/);
  state.aiChats[0].messages = [{ role: 'bot', text: 'Should I change the completion date?' }];
  assert.match(await ask('yes'), /haven’t made any changes/);
  assert.equal(state.tasks[0].endDate, '2027-02-02');
  assert.equal((await ai.submit('show agenda', '', { tier: 'off' })).ok, false);
  app.aiViewOnly = () => ({ demo: true });
  assert.equal((await ai.submit('show agenda', '', { tier: 'local' })).error, 'view-only');
});

test('schedule audit retains each date check and ignores missing dates', async () => {
  const { ai, state } = assistant();
  state.tasks = [
    { id: 'parent', startDate: '2027-02-02', endDate: '2027-02-05' },
    {
      id: 'child',
      startDate: '2027-02-01',
      endDate: '2027-02-06',
      parentId: 'parent',
      predecessors: ['parent']
    },
    { id: 'reverse', name: 'Setup', startDate: '2027-02-02', endDate: '2027-02-01' },
    { id: 'undated', parentId: 'missing', predecessors: ['missing'] }
  ];
  const result = await ai.submit('Audit', '', { tier: 'local', type: 'audit' });
  assert.match(result.text, /starts before parent parent/);
  assert.match(result.text, /ends after parent parent/);
  assert.match(result.text, /starts before predecessor parent finishes/);
  assert.match(result.text, /end before start/);
  assert.doesNotMatch(result.text, /undated/);
});
