// 커넥터 위치 지정… (user 12-06) in main.js - read as text (main.js needs Electron): the picked path handed to findcli.js at
// start and after a pick, the 30 s 'not found' forgotten when the game window appears, the ☰ items and words.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');

test('the picked path reaches findcli.js at start and after a pick', () => {
  assert.equal((main.match(/cli\.setChosen\(\(\) => cfg\.cliPath \|\| null\)/g) || []).length, 2);
  // the 커넥터 위치 card (shared/clicard.js, user 12-07): its set() keeps the pick (null = 자동 감지 found it)
  assert.match(main, /require\('\.\/shared\/clicard'\)\.create\(\{ get: \(\) => cfg\.cliPath \|\| null,/);
  assert.match(main, /set: \(file\) => \{ saveCfg\(\{ cliPath: file \|\| null \}\); cli\.setChosen/);
  assert.match(main, /cliCard\?\.keepTop\(\)/);
});

test('the game window appearing forgets a "not found" before the read it brings', () => {
  const at = main.indexOf('if (next.found && !game.found) cli.forget();');
  assert.ok(at > 0);
  assert.ok(at < main.indexOf('game = next;', at));
});

test('☰: the item always, the warning line only for a connector not found', () => {
  assert.match(main, /\{ id: 'cli-pick', type: 'item', label: '커넥터 위치 지정…', tip: cli\.shownPath\(cfg\.cliPath\) \? `지정: \$\{cli\.shownPath\(cfg\.cliPath\)\}` : '' \}/);
  assert.match(main, /const r = host \? await host\.pick\(\) : await connectorCard\(\)\.open\(\);/);       // inside mobingi-addon: the host's card
  assert.match(main, /state\.noexe \? \[\{ id: 'cli-pick', type: 'item', label: '⚠ AI 커넥터를 찾지 못했습니다', tip: '눌러서 커넥터 위치 지정', warn: true \}\]/);
  assert.match(main, /if \(id === 'cli-pick'\) setImmediate\(\(\) => void pickCli\(\)\);/);
});
