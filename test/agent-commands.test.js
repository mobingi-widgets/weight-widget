// src/agent-commands.js - the agent channel's commands (user 2026-12-02), on stand-in deps. Made-up items.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const agentCommands = require('../src/agent-commands');

function rig(o = {}) {
  let state = o.state ?? { phase: 'ready', updatedAt: 1764600000000, inventory: { current: 900, max: 1000 }, items: [
    { key: 'a', name: '통나무', category: 'Ingredient', label: '재료', location: 'inventory', count: 100 },
    { key: 'b', name: '철 광석', category: 'Ingredient', label: '재료', location: 'inventory', count: 50 },
    { key: 'c', name: '미지의 돌', category: 'Etc', label: '기타', location: 'account_storage', count: 3 }] };
  let autoRead = 60;
  const weights = new Map([['a', 2], ['b', 5]]);
  const cmds = Object.fromEntries(agentCommands.create({
    state: () => state, weights: () => weights, intervals: [5, 10, 15, 30, 60],
    read: async () => o.read ?? { ran: true, status: 'ok' },
    autoRead: () => autoRead, setAutoRead: (s) => { autoRead = s; },
  }).map((c) => [c.name, c]));
  return { run: async (name, args = {}) => cmds[name].handler(args, { by: 'test' }), cmds, set: (s) => { state = s; } };
}
const refused = (code) => (e) => e instanceof agentCommands.AgentError && e.code === code;

test('summary: the bag, each storage, the part no item explains', async () => {
  const s = await rig().run('summary');
  assert.deepEqual(s.bag, { current: 900, max: 1000, percent: 90 });
  assert.deepEqual(s.locations.인벤토리, { items: 2, count: 150, knownWeight: 450 });
  assert.deepEqual(s.locations.계정창고, { items: 1, count: 3, knownWeight: 0 });
  assert.equal(s.unaccounted, 450);
});

test('items: by weight or count, a storage, the first n; unknown weights null', async () => {
  const r = rig();
  assert.deepEqual((await r.run('items', { location: 'inventory' })).items.map((i) => [i.name, i.totalWeight]), [['철 광석', 250], ['통나무', 200]]);
  assert.deepEqual((await r.run('items', { by: 'count', n: 1 })).items.map((i) => i.name), ['통나무']);
  assert.equal((await r.run('items', { location: '계정창고' })).items[0].unitWeight, null);
  await assert.rejects(r.run('items', { location: 'bank' }), refused('bad_args'));
});

test('before a read: not_now; refresh keeps the cool-down; autoread intervals only', async () => {
  const r = rig({ state: { phase: 'off', error: '게임이 꺼져 있습니다.', items: [] }, read: { ran: true, status: 'off' } });
  await assert.rejects(r.run('summary'), (e) => refused('not_now')(e) && /꺼져/.test(e.message));
  await assert.rejects(r.run('refresh'), refused('not_now'));
  assert.equal((await rig({ read: { ran: false, ago: 2400 } }).run('refresh')).coolDown, 2);
  assert.equal((await rig().run('refresh')).status, 'ok');
  const a = rig();
  assert.deepEqual(await a.run('autoread', { seconds: 15 }), { seconds: 15 });
  await assert.rejects(a.run('autoread', { seconds: 7 }), refused('bad_args'));
  assert.ok(Object.values(a.cmds).every((c) => c.kind !== 'paid'));
});
