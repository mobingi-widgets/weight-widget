'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow } = require('electron');
const { readItems } = require('../src/model');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(condition, label) {
  for (let i = 0; i < 120; i++) {
    const value = await condition();
    if (value) return value;
    await sleep(50);
  }
  throw new Error('page did not reach expected state: ' + label);
}

async function capture(window, name) {
  const output = process.env.WEIGHT_WIDGET_CAPTURE;
  if (!output) return;
  await window.webContents.executeJavaScript("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
  fs.writeFileSync(path.join(output, name + '.png'), (await window.webContents.capturePage()).toPNG());
}

async function run({ win, settings, menu, smoke, tip, toast, raise, lock, setGame, chooseFixture, setCliPath }) {
  const configFile = path.join(path.dirname(smoke), 'overlay.json');
  assert.equal(JSON.parse(fs.readFileSync(configFile, 'utf8')).notice, 2);         // 이용 안내 2판 (AI 에이전트 창구, 12-02)
  assert.equal(win.isFocusable(), false);
  const runPage = (source) => win.webContents.executeJavaScript(source);
  chooseFixture({ phase: 'error', items: [], error: 'AI 커넥터를 확인해 주세요.' });
  // any failure before a first read: the broken plug and its one line (the why only in the tooltip)
  await waitFor(() => runPage("!document.querySelector('#offline').hidden"), 'connector picture');
  assert.equal(await runPage("document.body.innerText.includes('확인해 주세요')"), false);
  await runPage("document.querySelector('#offline').dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))");
  const tooltip = tip();
  const opacityCalls = [];
  const setOpacity = tooltip.setOpacity.bind(tooltip);
  tooltip.setOpacity = (value) => { opacityCalls.push(value); return setOpacity(value); };
  const runTip = (source) => tooltip.webContents.executeJavaScript(source);
  await waitFor(() => runTip("document.querySelector('#tip').textContent.includes('다시 조회')").catch(() => false), 'connector tooltip');
  assert.equal(tooltip.isFocusable(), false);

  // the connector off (exit 5): quiet - a dim "—", no "!", why in the tooltip
  chooseFixture({ phase: 'off', error: '게임 설정의 ‘MM AI 에이전트 활성화’가 꺼져 있습니다.', items: [], inventory: null });
  // nothing read yet: the broken plug in the middle and its words; the total and the bottom badge gone
  await waitFor(() => runPage("!document.querySelector('#offline').hidden"), 'connector off');
  assert.equal(await runPage("document.querySelector('#offline span').textContent"), 'AI 커넥터 연결 실패');
  assert.equal(await runPage("document.querySelector('#blank').hidden && document.querySelector('#map').hidden"), true);
  assert.equal(await runPage("getComputedStyle(document.querySelector('#total')).visibility"), 'hidden');
  assert.equal(await runPage("document.querySelector('#offline').tipModel.lines[0]"), '게임 설정의 ‘MM AI 에이전트 활성화’가 꺼져 있습니다.');
  assert.equal(await runPage("document.querySelectorAll('#offline svg use').length"), 2);
  await capture(win, 'off');
  // read, nothing in the storage: the blank mark, no tiles
  chooseFixture({ phase: 'ready', updatedAt: Date.now(), items: [], inventory: { current: 0, max: 450 } });
  await waitFor(() => runPage("!document.querySelector('#blank').hidden && document.querySelectorAll('.tile').length === 0"), 'empty storage');
  await capture(win, 'empty');

  const raw = { DisplayName: '<color=#FFC448>생명의 마나석</color>', Category: 'Ingredient', CategoryDisplayName: '재료', Count: 100 };
  const fixture = readItems(['inventory', 'character_storage', 'account_storage'].map((Location) => ({ ...raw, Location })));
  fixture.push(...readItems([
    { ...raw, DisplayName: '예시 통나무', Location: 'inventory', Count: 220 },
    { ...raw, DisplayName: '얼음의 결정', Location: 'inventory', Count: 140 },
    { ...raw, DisplayName: '상급 항마석 가루', Location: 'inventory', Count: 320 },
    { ...raw, DisplayName: '긴 줄기', Location: 'inventory', Count: 75 },
    { ...raw, DisplayName: '예시 광석', Location: 'account_storage', Count: 50 },
    { ...raw, DisplayName: '<color=#FFC448>특제 얼음 딸기주스</color>', Category: 'Quest', Location: 'character_storage', Count: 4 },
  ]));
  chooseFixture({ phase: 'ready', updatedAt: Date.now(), items: fixture, inventory: { current: 9, max: 45 } });
  // four items and the bag's weight no item explains (9 - 7.75): a tile of its own (user 2026-11-30)
  await waitFor(() => runPage("document.querySelectorAll('.tile').length === 5"), 'initial treemap');
  assert.equal(await runPage("document.querySelectorAll('footer, #detail, #coverage').length"), 0);
  assert.equal(await runPage("document.querySelectorAll('[title], #edit, #blank-action').length"), 0);
  assert.equal(await runPage("document.querySelector('.tile[data-group=unaccounted]').tipModel.rows[0][1]"), '1.25');
  assert.deepEqual(await runPage("document.querySelector('.tile[data-group=unaccounted]').tipModel.lines"), ['- AI 커넥터 조회 불가 아이템', '- 장비/룬/보석 등']);
  // a tall tile: (수량) small on its own line above the name, the name, 무게 big (the tiles are sized by weight)
  assert.deepEqual(await runPage("(() => { const t = [...document.querySelectorAll('.tile')].find((b) => b.querySelector('.nm')?.textContent.startsWith('상급 항마석 가루')); return [...t.children].map((c) => [c.className, c.textContent]); })()"), [['aux', '(320)'], ['nm', '상급 항마석 가루'], ['big', '3.2']]);
  await capture(win, 'overlay');
  await runPage("document.querySelector('[data-mode=count]').click()");
  // sized by count: (무게) small, the name, 수량 big
  assert.deepEqual(await runPage("(() => { const t = [...document.querySelectorAll('.tile')].find((b) => b.querySelector('.nm')?.textContent.startsWith('상급 항마석 가루')); return [...t.children].map((c) => [c.className, c.textContent]); })()"), [['aux', '(3.2)'], ['nm', '상급 항마석 가루'], ['big', '320개']]);
  await capture(win, 'overlay-count');
  assert.equal(await runPage("document.querySelectorAll('.tile[data-group=unaccounted]').length"), 0);   // (counts: no weight part)
  await runPage("document.querySelector('[data-mode=weight]').click()");
  opacityCalls.length = 0;
  await runPage("document.querySelector('.tile:not([data-group=unaccounted])').dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))");
  await waitFor(() => runTip("document.querySelector('#tip').textContent.includes('개당 무게')"), 'item tooltip');
  await waitFor(() => opacityCalls.includes(1), 'tooltip revealed after measurement');
  assert.ok(tooltip.getBounds().height >= 75);
  await capture(tooltip, 'tooltip');

  const initialWidth = win.getBounds().width;
  const openMenu = () => runPage("document.querySelector('#menu').click()");
  await openMenu();
  await waitFor(() => opacityCalls.at(-1) === 0, 'tooltip concealed under the menu');
  const menuWindow = await waitFor(menu, 'open menu');
  const runMenu = (source) => menuWindow.webContents.executeJavaScript(source);
  await waitFor(() => runMenu("document.querySelectorAll('.row.stepper').length === 2"), 'menu scale and text options');
  for (const label of ['개발 버전입니다', '아이템 무게 설정', '알림', '자동 잠금', '투명도', '잠금 때 작게', '칸 표시']) {
    assert.equal(await runMenu(`document.body.textContent.includes(${JSON.stringify(label)})`), true);
  }
  await capture(menuWindow, 'menu');
  await runMenu("document.querySelectorAll('.row.stepper')[1].querySelector('.icon-btn:last-child').click()");
  await waitFor(() => runPage("document.documentElement.style.getPropertyValue('--font-scale') === '1.1'"), 'text increase');
  assert.equal(win.getBounds().width, initialWidth);
  await runMenu("document.querySelectorAll('.row.stepper')[0].querySelector('.icon-btn:last-child').click()");
  await waitFor(() => win.getBounds().width > initialWidth, 'overlay scale increase');
  const savedDisplay = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  assert.equal(savedDisplay.scale, 110);
  assert.equal(savedDisplay.text, 110);
  await runMenu("window.ctx.pick('__close')");
  await sleep(300);

  // 커넥터를 찾지 못할 때 (user 12-06): the ⚠ line first (red, opens the picker), the item always - "지정: <경로>"
  setCliPath('D:\\Games\\MabinogiMobile\\MabinogiMobile_CLI.exe');
  chooseFixture({ phase: 'error', noexe: true, items: fixture, inventory: { current: 9, max: 45 }, updatedAt: Date.now(),
    error: 'AI 커넥터를 찾지 못했습니다 · ☰ → 커넥터 위치 지정…' });
  await openMenu();
  const noexeMenu = await waitFor(menu, 'menu (no connector)');
  const runNoexe = (source) => noexeMenu.webContents.executeJavaScript(source);
  await waitFor(() => runNoexe("(document.querySelector('.row')?.textContent || '').trim() === '⚠ AI 커넥터를 찾지 못했습니다'"), 'the ⚠ line first');
  assert.equal(await runNoexe("document.querySelector('.row').classList.contains('warn')"), true);
  await runNoexe("[...document.querySelectorAll('.row')].find((r) => r.textContent.trim() === '커넥터 위치 지정…').dispatchEvent(new MouseEvent('mouseenter'))");
  await waitFor(() => runNoexe("document.getElementById('hint').textContent.startsWith('지정: D:')"), '지정: <경로>');
  await capture(noexeMenu, 'menu-noexe');
  await runNoexe("window.ctx.pick('__close')");
  await sleep(300);
  setCliPath(null);
  chooseFixture({ phase: 'ready', updatedAt: Date.now(), items: fixture, inventory: { current: 9, max: 45 } });

  await runPage("document.querySelector('[data-location=account_storage]').click()");
  await waitFor(() => runPage("document.querySelector('#total').textContent === '1'"), 'account storage');
  assert.equal(await runPage("document.querySelectorAll('.tile[data-group=unaccounted]').length"), 0);   // (a storage: no whole weight)
  // 잠금 때 작게: the one line - the bag N %, the storages their known weight
  // (the bag's grid first: reads that come while it is small must not leave it cut into one row - user 12-10)
  await runPage("document.querySelector('[data-location=inventory]').click()");
  await waitFor(() => runPage("document.querySelectorAll('.tile').length === 5"), 'bag grid before small');
  const tileBoxes = "JSON.stringify([...document.querySelectorAll('.tile')].map((t) => [t.dataset.key, t.style.left, t.style.top, t.style.width, t.style.height]))";
  const bagGrid = await runPage(tileBoxes);
  assert.ok(new Set(JSON.parse(bagGrid).map((box) => box[2])).size > 1, 'the bag grid has more than one row');
  const fullBounds = win.getBounds();
  // (the size main.js gives it - MINI 290 x 30 at this zoom)
  win.setBounds({ ...fullBounds, width: Math.round(290 * win.webContents.getZoomFactor()), height: Math.round(30 * win.webContents.getZoomFactor()) });
  win.webContents.send('weight-state', { type: 'mini', on: true });
  await waitFor(() => runPage("document.body.classList.contains('mini') && !document.querySelector('#mini').hidden"), 'small line');
  assert.deepEqual(await runPage("[...document.querySelectorAll('#mini .cell b')].map((b) => b.textContent)"), ['20%', '2', '1']);
  assert.equal(await runPage("getComputedStyle(document.querySelector('#root')).display"), 'none');
  await capture(win, 'mini');
  // locked on the one line and shaken: the lock's hint fits the line (compact bound) - 🔒 and words side by side, small
  win.webContents.send('weight-state', { type: 'lock', on: true, state: 'locked', hint: 'big', wiggle: 1, axis: 'x', faded: false, dim: 0.5, side: 'right' });
  await waitFor(() => runPage("document.querySelector('#lockhint')?.classList.contains('compact')"), 'lock hint on the line');
  assert.deepEqual(await runPage("(() => { const h = document.querySelector('#lockhint'); return [getComputedStyle(h).flexDirection, getComputedStyle(h.querySelector('.lk')).fontSize, h.textContent.includes('흔들어 해제')]; })()"),
    ['row', '16px', true]);
  win.setBounds({ ...fullBounds, width: Math.round(290 * win.webContents.getZoomFactor()), height: Math.round(30 * win.webContents.getZoomFactor()) });
  await new Promise((r) => setTimeout(r, 300));
  await capture(win, 'mini-shake');
  win.webContents.send('weight-state', { type: 'lock', on: true, state: 'open', hint: 'none', wiggle: 1, axis: 'x', faded: false, dim: 1, side: 'right' });
  // the connector lost: the small broken plug and one line instead of the numbers, why in the tooltip
  chooseFixture({ phase: 'off', error: '게임이 꺼져 있습니다.', updatedAt: Date.now(), items: fixture, inventory: { current: 9, max: 45 } });
  await waitFor(() => runPage("document.querySelector('#mini').classList.contains('lost')"), 'small line lost');
  assert.equal(await runPage("document.querySelector('#mini .lost').innerText.trim()"), '커넥터 연결 끊김');
  assert.equal(await runPage("getComputedStyle(document.querySelector('#mini .cell')).display"), 'none');
  assert.equal(await runPage("document.querySelector('#mini').tipModel.lines[0]"), '게임이 꺼져 있습니다.');
  win.setBounds({ ...fullBounds, width: Math.round(290 * win.webContents.getZoomFactor()), height: Math.round(30 * win.webContents.getZoomFactor()) });
  await capture(win, 'mini-lost');
  chooseFixture({ phase: 'ready', updatedAt: Date.now(), items: fixture, inventory: { current: 9, max: 45 } });
  await waitFor(() => runPage("!document.querySelector('#mini').classList.contains('lost')"), 'small line back');
  chooseFixture({ phase: 'ready', updatedAt: Date.now(), items: fixture, inventory: { current: 9, max: 45 } });
  await sleep(150);
  chooseFixture({ phase: 'ready', updatedAt: Date.now(), items: fixture, inventory: { current: 9, max: 45 } });
  await sleep(150);
  assert.equal(await runPage("document.querySelectorAll('.tile').length"), 0, 'no tiles cut while small');
  win.webContents.send('weight-state', { type: 'mini', on: false });
  win.setBounds(fullBounds);
  await waitFor(() => runPage("!document.body.classList.contains('mini')"), 'small line off');
  await waitFor(async () => await runPage(tileBoxes) === bagGrid, 'the bag grid as it was, not one row');

  // 그 외 N종 (user 2026-11-30): 80 items in a storage - 35 tiles and 그 외 45종; clicked: that group alone (35 and
  // 그 외 10종), again: the last 10; "‹ 전체" back to the top
  const many = readItems(Array.from({ length: 80 }, (_, i) => ({ ...raw, DisplayName: `예시 재료 ${i + 1}`, Location: 'character_storage', Count: 200 - i })));
  chooseFixture({ phase: 'ready', updatedAt: Date.now(), items: [...fixture, ...many], inventory: { current: 9, max: 45 } });
  await runPage("document.querySelector('[data-location=character_storage]').click()");
  await runPage("document.querySelector('[data-mode=count]').click()");
  const level = () => runPage("({ tiles: document.querySelectorAll('.tile').length, rest: document.querySelector('.tile[data-key=rest]')?.getAttribute('aria-label') || null, up: !document.querySelector('#up').hidden, total: document.querySelector('#total').textContent })");
  let lv = await level();
  assert.equal(lv.tiles, 36, JSON.stringify(lv));
  assert.ok(lv.rest.startsWith('그 외 47종') && !lv.up, JSON.stringify(lv));
  assert.deepEqual(await runPage("document.querySelector('.tile[data-key=rest]').tipModel.lines"), ['클릭하여 자세히 보기']);
  await runPage("document.querySelector('.tile[data-key=rest]').click()");
  lv = await level();
  assert.ok(lv.tiles === 36 && lv.rest.startsWith('그 외 12종') && lv.up, JSON.stringify(lv));
  await capture(win, 'zoom');
  await runPage("document.querySelector('.tile[data-key=rest]').click()");
  lv = await level();
  assert.ok(lv.tiles === 12 && lv.rest === null && lv.up, JSON.stringify(lv));
  await runPage("document.querySelector('#up').click()");
  lv = await level();
  assert.ok(lv.tiles === 36 && !lv.up, JSON.stringify(lv));
  // tiles of many sizes (real names from the DB, made-up counts): the small bracketed count goes where it fits -
  // above the name / after the name / after the weight / nowhere - and never makes the name lose letters
  const mixed = readItems([['검은 물고기', 2368], ['감자', 1530], ['광석', 900], ['개암 버섯', 600], ['갈색송어', 300],
    ['고기', 150], ['겨울나방', 60], ['가죽', 40], ['건강 드링크', 20], ['강철사슬', 12], ['가죽 받침', 8]]
    .map(([DisplayName, Count]) => ({ ...raw, DisplayName, Location: 'character_storage', Count })));
  chooseFixture({ phase: 'ready', updatedAt: Date.now(), items: [...fixture.filter((i) => i.location !== 'character_storage'), ...mixed], inventory: { current: 9, max: 45 } });
  await runPage("document.querySelector('[data-mode=weight]').click()");
  const placed = await runPage(`[...document.querySelectorAll('.tile')].map((t) => { const nm = t.querySelector('.nm'); const aux = t.querySelector('.aux');
    return { name: nm.firstChild ? nm.firstChild.textContent : '', whole: nm.scrollWidth <= nm.clientWidth + 0.5 || !nm.querySelector('.aux'),
      where: !aux ? 'none' : aux.parentElement === t ? 'line' : aux.parentElement === nm ? 'name' : 'value' }; })`);
  assert.ok(placed.every((t) => t.whole), JSON.stringify(placed));                         // (the name never cut by it)
  assert.ok(new Set(placed.map((t) => t.where)).size >= 2, JSON.stringify(placed));       // (more than one place used)
  await capture(win, 'mixed');
  await runPage("document.querySelector('[data-location=account_storage]').click()");
  chooseFixture({ phase: 'ready', updatedAt: Date.now(), items: fixture, inventory: { current: 9, max: 45 } });
  await openMenu();
  await runMenu("Array.from(document.querySelectorAll('.row.item')).find(row => row.textContent.includes('아이템 무게 설정')).click()");
  const card = await waitFor(() => settings() && !settings().webContents.isLoading() && settings().isVisible() && settings(), 'open modal');
  assert.ok(Math.abs(card.webContents.getZoomFactor() - 1.1) < 0.001);
  const runCard = (source) => card.webContents.executeJavaScript(source);
  await waitFor(() => runCard("document.querySelector('#base').textContent === '0.01'"), 'modal default');
  assert.equal(await runCard("document.querySelector('#name').textContent"), '생명의 마나석');
  assert.equal(await runCard("getComputedStyle(document.querySelector('#name span')).color"), 'rgb(255, 196, 72)');
  await runCard("document.querySelector('#search').value = 'FFC448'; document.querySelector('#search').dispatchEvent(new Event('input'))");
  assert.equal(await runCard("document.querySelector('#items').children.length"), 0);
  await runCard("document.querySelector('#search').value = '마나석'; document.querySelector('#search').dispatchEvent(new Event('input'))");
  assert.equal(await runCard("document.querySelector('#items button span').textContent"), '생명의 마나석');
  const order = [];
  for (const [name, window] of [['overlay', win], ['toast', toast()], ['dialog', card]]) {
    window.moveTop = () => { order.push(name); };
  }
  await runCard("document.querySelector('#weight').value = '0.03'; document.querySelector('#save').click()");
  await waitFor(() => runPage("document.querySelector('#total').textContent === '3'"), 'saved override');
  await waitFor(() => order.includes('toast') && order.lastIndexOf('dialog') > order.lastIndexOf('toast'), 'dialog stays above a new toast');
  order.length = 0;
  raise();
  assert.deepEqual(order, ['overlay', 'toast', 'dialog']);
  const data = path.join(path.dirname(smoke), 'weight-overrides.json');
  const existingKey = JSON.stringify(['Quest', '<color=#FFC448>특제 얼음 딸기주스</color>']);
  const savedKey = JSON.stringify(['Ingredient', raw.DisplayName]);
  assert.deepEqual(JSON.parse(fs.readFileSync(data, 'utf8')).items, { [existingKey]: 0.25, [savedKey]: 0.03 });
  await runCard("document.querySelector('#search').value = ''; document.querySelector('#search').dispatchEvent(new Event('input'))");
  await capture(card, 'settings');
  await runCard("document.querySelector('#reset').click()");
  await waitFor(() => runPage("document.querySelector('#total').textContent === '1'"), 'restored default');
  assert.deepEqual(JSON.parse(fs.readFileSync(data, 'utf8')).items, { [existingKey]: 0.25 });
  await runCard("document.querySelector('#done').click()");
  await waitFor(() => !settings(), 'close modal');
  await runPage("document.querySelector('[data-location=character_storage]').click()");
  await waitFor(() => runPage("document.querySelector('#total').textContent === '2'"), 'preexisting user override remains applied');

  await openMenu();
  await runMenu("window.ctx.pick('applog')");
  const log = await waitFor(() => BrowserWindow.getAllWindows().find((window) => window.isVisible() && window.webContents.getURL().endsWith('/applog.html')), 'app log');
  await waitFor(() => log.webContents.executeJavaScript("document.body.textContent.includes('개당 무게를 저장했습니다')"), 'log entries');
  log.close();

  setGame({ found: true, minimized: false, front: 'game', rect: [0, 0, 1200, 800] });
  await openMenu();
  await runMenu("window.ctx.pick('lock-toggle')");
  await waitFor(() => JSON.parse(fs.readFileSync(configFile, 'utf8')).lock === true, 'lock toggle');
  await runMenu("window.ctx.pick('__close')");
  const now = Date.now();
  lock.sample({ x: -2000, y: -2000 }, now);
  lock.sample({ x: -2000, y: -2000 }, now + 3500);
  assert.equal(lock.locked(), true);
  await waitFor(() => runPage("document.body.classList.contains('locked')"), 'lock dims overlay');
  lock.menuAct('lock-release');
  assert.equal(lock.locked(), false);
  fs.writeFileSync(smoke, JSON.stringify({ ok: true }));
}

module.exports = { run };
