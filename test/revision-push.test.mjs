import { Presence } from '../src/cloud/presence.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { cloudPushRevChangedIfCopies } from '../src/cloud/projects.js';

test('an accepted revision signals connected sessions even with no registered copies', async () => {
  const sent = [];
  const env = {
    DB: { prepare: () => ({ bind: () => ({ first: async () => ({ copies: 0 }) }) }) },
    PRESENCE: {
      idFromName: id => id,
      get: id => ({ fetch: async req => sent.push([id, await req.json()]) })
    }
  };
  await cloudPushRevChangedIfCopies(env, 'fixture', 'stamp', { type: 'owner' }, 9);
  assert.deepEqual(sent, [['fixture', { type: 'rev-changed', revision: 9 }]]);
});

test('team sockets receive revision signals without roster or project fields', async () => {
  const sent = [];
  const socket = att => ({
    deserializeAttachment: () => att,
    send: text => sent.push(JSON.parse(text))
  });
  const presence = new Presence(
    {
      getWebSockets: () => [socket({ authed: true, revisionOnly: true }), socket({ authed: false })]
    },
    {}
  );
  presence.broadcast(JSON.stringify({ type: 'join', name: 'Owner' }));
  await presence.fetch(
    new Request('https://presence.internal/broadcast', {
      method: 'POST',
      body: JSON.stringify({ type: 'rev-changed', revision: 10, extra: 'omit' })
    })
  );
  assert.deepEqual(sent, [{ type: 'rev-changed', revision: 10 }]);
});

test('two owner devices see one collaborator without exposing the roster to the team', () => {
  const sent = [];
  const socket = (id, person, revisionOnly) => ({
    deserializeAttachment: () => ({
      id,
      person,
      name: revisionOnly ? 'Manager' : 'Owner',
      authed: true,
      revisionOnly
    }),
    send: text => sent.push([id, JSON.parse(text)])
  });
  const all = [
    socket('desktop', 'owner', false),
    socket('phone', 'owner', false),
    socket('m1', 'team:1', true),
    socket('m2', 'team:1', true)
  ];
  const p = new Presence({ getWebSockets: () => all }, {});
  p.refreshOwners();
  assert.deepEqual(
    sent.map(([id, msg]) => [id, msg.members.map(m => m.name)]),
    [
      ['desktop', ['Manager']],
      ['phone', ['Manager']]
    ]
  );
  assert.equal(JSON.stringify(sent).includes('team:1'), false);
});
