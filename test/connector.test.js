'use strict';

// connector.js against a stand-in execFile - no real CLI is ever started here.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runCli, snapshot, encodeBody, ALLOWED } = require('../src/connector');

const NO_LAST = path.join(os.tmpdir(), 'weight-widget-test-no-such-file.json');
// a stand-in execFile: records what it was asked, answers (err, stdout)
function fake(answer) {
  const calls = [];
  const impl = (exe, argv, opts, cb) => { calls.push({ exe, argv, opts }); const [err, out] = answer(argv); setImmediate(() => cb(err, Buffer.from(out || '', 'utf8'))); };
  return { calls, impl };
}
const run = (command, f, more = {}) => runCli(command, { exe: 'cli.exe', lastPath: NO_LAST, execFileImpl: f.impl, ...more });

test('only the two free reads are allowed - anything else is refused before a process starts', async () => {
  assert.deepEqual([...ALLOWED].sort(), ['get_inventory', 'get_items']);
  const f = fake(() => [null, '{}']);
  for (const c of ['execute_crafting', 'execute_gathering', 'execute_altering', 'write_chat', 'complete_altering_work', 'get_my_info']) {
    await assert.rejects(run(c, f), (e) => e.status === 'refused');
  }
  assert.equal(f.calls.length, 0);
});

// where the exe is: findcli.js (its own test); here only that a read uses it and a missing one says where it looked
test('the exe comes from findcli; a missing one is noexe with where it looked', async () => {
  const f = fake(() => [Object.assign(new Error('spawn'), { code: 'ENOENT' })]);
  const error = await runCli('get_items', { lastPath: NO_LAST, execFileImpl: f.impl, locate: async () => 'MabinogiMobile_CLI.exe',
    searched: () => '찾아본 곳: 레지스트리 없음 · PATH' }).catch((e) => e);
  assert.equal(f.calls[0].exe, 'MabinogiMobile_CLI.exe');
  assert.equal(error.status, 'noexe');
  assert.equal(error.message, 'MabinogiMobile_CLI.exe를 찾지 못함 · 찾아본 곳: 레지스트리 없음 · PATH');
});

test('a body: ASCII as it is, Korean as base64 of its UTF-8', async () => {
  assert.equal(encodeBody('{"category":"Ingredient"}'), '{"category":"Ingredient"}');
  assert.equal(encodeBody('감자'), `base64:${Buffer.from('감자', 'utf8').toString('base64')}`);
  const f = fake(() => [null, '[]']);
  await run('get_items', f, { body: '{"name":"감자"}' });
  assert.deepEqual(f.calls[0].argv, ['get_items', `base64:${Buffer.from('{"name":"감자"}', 'utf8').toString('base64')}`]);
  await run('get_items', f);
  assert.deepEqual(f.calls[1].argv, ['get_items']);
  assert.equal(f.calls[1].opts.windowsHide, true);
});

test('failures carry a status: off (with its reason) · noexe · timeout · blocked · bad', async () => {
  const off = fake(() => [Object.assign(new Error('x'), { code: 5 }), '{"reason":"option_off"}']);
  await assert.rejects(run('get_items', off), (e) => e.status === 'off' && e.reason === 'option_off');
  await assert.rejects(run('get_items', fake(() => [Object.assign(new Error('x'), { code: 5 }), '{"reason":"game_off"}'])), (e) => e.reason === 'game_off');
  await assert.rejects(run('get_items', fake(() => [Object.assign(new Error('x'), { code: 'ENOENT' }), ''])), (e) => e.status === 'noexe');
  await assert.rejects(run('get_items', fake(() => [Object.assign(new Error('x'), { killed: true }), ''])), (e) => e.status === 'timeout');
  await assert.rejects(run('get_items', fake(() => [null, '{"status":"blocked","kind":"continuous_run_limit"}'])), (e) => e.status === 'blocked');
  await assert.rejects(run('get_items', fake(() => [null, '{"error":"unknown"}'])), (e) => e.status === 'bad');
  await assert.rejects(run('get_items', fake(() => [null, '{"status":"rejected"}'])), (e) => e.status === 'bad');
  await assert.rejects(run('get_items', fake(() => [null, 'not json'])), (e) => e.status === 'bad');
  await assert.rejects(run('get_items', fake(() => [null, ''])), (e) => e.status === 'bad');
});

test('an empty stdout: the CLI\'s last-response.json, only when written just now', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'weight-widget-conn-'));
  const last = path.join(dir, 'last-response.json');
  fs.writeFileSync(last, '[{"DisplayName":"가상 재료","Category":"Ingredient","Location":"inventory","Count":1}]');
  const rows = await run('get_items', fake(() => [null, '']), { lastPath: last });
  assert.equal(rows[0].DisplayName, '가상 재료');
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(last, old, old);
  await assert.rejects(run('get_items', fake(() => [null, '']), { lastPath: last }), (e) => e.status === 'bad');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('snapshot: the items and the bag weight (the integer field first)', async () => {
  const answers = {
    get_items: [{ DisplayName: '가상 재료', Category: 'Ingredient', Location: 'inventory', Count: 3 }],
    get_inventory: { CurrentInventoryWeight: 120, CurrentInventoryWeightAsDecimal: 120.4, MaxInventoryWeight: 450 },
  };
  const asked = [];
  const s = await snapshot(async (c) => { asked.push(c); return answers[c]; });
  assert.deepEqual(asked, ['get_items', 'get_inventory']);
  assert.equal(s.items.length, 1);
  assert.deepEqual(s.inventory, { current: 120, max: 450 });
  const none = await snapshot(async (c) => (c === 'get_items' ? [] : {}));
  assert.equal(none.inventory, null);
  await assert.rejects(snapshot(async () => ({ odd: true })), (e) => e.status === 'bad');
});

// the mobingi-addon host's game broker may answer these reads from a 5 s cache once the app says so - no read here
// needs a fresh one (docs/game-broker-design.md)
test('package.json declares the game broker cache (mobingi.gameCache 1)', () => {
  assert.equal(require('../package.json').mobingi?.gameCache, 1);
});
