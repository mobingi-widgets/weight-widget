'use strict';

const api = window.weightWidget;
const $ = (id) => document.getElementById(id);
const map = $('map');
const format = Intl.NumberFormat('ko-KR', { maximumFractionDigits: 3 });
const percent = Intl.NumberFormat('ko-KR', { style: 'percent', maximumFractionDigits: 1 });
let state = { phase: 'loading', items: [], weights: [] };
let selectedLocation = 'inventory';
let mode = 'weight';
let chosenMode = false;
let selected = null;
let tipTarget = null;

function tipModel(item) {
  return {
    title: item.name, nameRuns: item.nameRuns,
    rows: item.extra ? [] : [
      ['분류', item.label],
      ['수량', format.format(item.count) + '개'],
      ['개당 무게', item.weight == null ? '미확인' : format.format(item.weight)],
      ['합계 무게', item.weight == null ? '미확인' : format.format(item.count * item.weight)],
    ],
  };
}

function select(item) {
  selected = item.key;
  api.send('select', item.extra ? null : item.key);
  for (const tile of map.children) tile.setAttribute('aria-pressed', String(tile.dataset.key === selected));
  const detail = $('detail');
  paintItemName(detail, item);
  if (!item.extra) detail.append(' · ' + format.format(item.count) + '개');
  detail.tipModel = tipModel(item);
}

function tile(item, x, y, w, h) {
  const button = document.createElement('button');
  button.className = 'tile tipm';
  button.dataset.key = item.key;
  button.dataset.group = item.extra ? 'other' : item.category.split('_')[0];
  Object.assign(button.style, { left: x+'%', top: y+'%', width: w+'%', height: h+'%' });
  const name = document.createElement('span');
  const value = document.createElement('span');
  paintItemName(name, item);
  value.textContent = format.format(item.size) + (mode === 'count' ? '개' : '');
  button.append(name, value);
  button.tipModel = tipModel(item);
  button.setAttribute('aria-label', item.name + ' · ' + value.textContent);
  button.onclick = () => select(item);
  map.append(button);
}

function split(items, x, y, w, h) {
  if (items.length === 1) { tile(items[0], x, y, w, h); return; }
  const total = items.reduce((sum, item) => sum + item.size, 0);
  let index = 1, a = items[0].size;
  while (index < items.length - 1 && a + items[index].size / 2 < total / 2) a += items[index++].size;
  const share = a / total;
  if (w * map.clientWidth >= h * map.clientHeight) {
    split(items.slice(0, index), x, y, w * share, h);
    split(items.slice(index), x + w * share, y, w * (1 - share), h);
  } else {
    split(items.slice(0, index), x, y, w, h * share);
    split(items.slice(index), x, y + h * share, w, h * (1 - share));
  }
}

// nothing read and the connector not answering: the broken plug in the middle, why in its tooltip; the total and the
// bottom badge go (no "—" over and over - user 2026-11-30)
function offline() {
  map.hidden = true;
  $('blank').hidden = true;
  $('offline').hidden = false;
  document.body.classList.add('offline');
  $('offline').tipModel = { title: 'AI 커넥터 연결 실패', lines: [state.error, '☰ → 다시 조회를 누릅니다.'] };
  $('offline').setAttribute('aria-label', 'AI 커넥터 연결 실패 · ' + state.error);
}

function empty(mark, title, lines = []) {
  map.hidden = true;
  $('blank').hidden = false;
  $('blank-mark').textContent = mark;
  $('blank').tipModel = { title, lines };
  $('blank').setAttribute('aria-label', title);
}

function renderCoverage(items, known) {
  const coverage = $('coverage');
  const bar = $('coverage-bar');
  const counts = [['확인', known + '종'], ['전체', items.length + '종']];
  let label = known + '/' + items.length;
  let model = { title: '무게 확인', rows: counts };
  let share = null;
  if (state.phase === 'off') {
    // the connector off: quiet - a dim mark, why in the tooltip
    label = '—';
    model = { title: 'AI 커넥터 꺼짐', lines: [state.error,
      ...(state.updatedAt ? ['마지막으로 조회한 결과를 표시합니다.'] : []),
      '켠 뒤 ☰ → 다시 조회를 누릅니다.'] };
  } else if (state.phase === 'error') {
    label = '!';
    model = { title: 'AI 커넥터', lines: [state.error,
      ...(state.updatedAt ? ['마지막으로 조회한 결과를 표시합니다.'] : []),
      '☰ → 앱 로그 보기에서 확인합니다.'] };
  } else if (state.phase === 'loading') {
    label = '…';
    model = { title: 'AI 커넥터', lines: ['보관처를 조회합니다.'] };
  } else if (mode === 'weight' && selectedLocation === 'inventory' && state.inventory) {
    const actual = state.inventory.current;
    const accounted = items.reduce((sum, item) => sum + (item.weight ?? 0) * item.count, 0);
    const remainder = actual - accounted;
    label = '미집계 —';
    model = { title: '인벤토리 미집계 무게',
      rows: [['게임 전체 무게', format.format(actual)], ['확인 품목 합계', format.format(accounted)]],
      lines: ['개당 무게 미확인 품목과 커넥터 조회 범위 밖의 무게가 포함될 수 있습니다.'] };
    if (remainder < -0.001) {
      model.lines = ['확인 품목 합계가 게임 전체 무게를 넘습니다.', '개당 무게 설정을 확인합니다.'];
    } else if (actual > 0) {
      const unaccounted = Math.max(0, remainder);
      share = unaccounted / actual;
      label = '미집계 ' + percent.format(share);
      model.rows.push(['미집계 무게', format.format(unaccounted)]);
    } else {
      model.lines = ['게임 전체 무게가 0이면 비중을 계산할 수 없습니다.'];
    }
  } else if (mode === 'weight' && items.length) {
    const total = items.reduce((sum, item) => sum + item.count, 0);
    const unknown = items.reduce((sum, item) => sum + (item.weight === null ? item.count : 0), 0);
    share = unknown / total;
    label = '미확인 수량 ' + percent.format(share);
    model = { title: '무게 미확인 품목의 수량 비중',
      rows: [['미확인 수량', format.format(unknown) + '개'], ['전체 수량', format.format(total) + '개']],
      lines: ['보관처의 전체 무게를 조회할 수 없어 수량으로 비교합니다.'] };
  }
  coverage.classList.toggle('bad', state.phase === 'error');
  coverage.classList.toggle('dim', state.phase === 'off');
  coverage.tipModel = model;
  coverage.setAttribute('aria-label', model.title + ' · ' + label);
  $('coverage-label').textContent = label;
  bar.hidden = share === null;
  if (share !== null) bar.firstElementChild.style.width = share * 100 + '%';
}

function render() {
  const weights = new Map(state.weights.map((row) => [row.key, row.weight]));
  const items = state.items.filter((item) => item.location === selectedLocation)
    .map((item) => ({ ...item, weight: weights.get(item.key) ?? null }));
  const known = items.filter((item) => item.weight !== null).length;
  if (!chosenMode && state.updatedAt) mode = known ? 'weight' : 'count';

  for (const button of document.querySelectorAll('[data-location],[data-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode || button.dataset.location === selectedLocation));
  }
  $('bag').textContent = selectedLocation === 'inventory' && state.inventory
    ? format.format(state.inventory.current) + ' / ' + format.format(state.inventory.max) : '';
  $('bag').tipModel = { title: '인벤토리 무게', lines: ['게임의 현재 무게와 최대 무게를 표시합니다.'] };
  renderCoverage(items, known);
  $('offline').hidden = true;
  document.body.classList.remove('offline');
  showTip(null);
  map.replaceChildren();
  $('detail').textContent = '';
  $('detail').tipModel = null;
  if (!state.updatedAt) {
    $('total').textContent = '—';
    $('total').tipModel = $('coverage').tipModel;
    if (state.phase === 'off' || state.phase === 'error') offline();
    else empty('…', '조회 중', ['AI 커넥터에서 보관처를 읽습니다.']);
    return;
  }

  const ranked = items.map((item) => ({ ...item, size: mode === 'count' ? item.count : (item.weight ?? 0) * item.count }))
    .filter((item) => item.size > 0).sort((a, b) => b.size - a.size || a.name.localeCompare(b.name, 'ko'));
  const total = ranked.reduce((sum, item) => sum + item.size, 0);
  $('total').textContent = format.format(total) + (mode === 'count' ? '개' : '');
  $('total').tipModel = mode === 'count' ? { title: '보관처 수량 합계' }
    : { title: '확인된 무게 합계', lines: ['개당 무게를 확인한 품목만 합산합니다.'] };
  if (!ranked.length) {
    selected = null;
    api.send('select', null);
    if (!items.length) empty('—', '빈 보관처', ['조회된 아이템이 없습니다.']);
    else empty('—', '표시할 무게 없음', ['수량 탭에서 아이템을 확인합니다.']);
    return;
  }

  const tiles = ranked.slice(0, 35);
  if (ranked.length > tiles.length) {
    const rest = ranked.slice(tiles.length);
    tiles.push({ key: 'rest', extra: true, name: '그 외 ' + rest.length + '종', size: rest.reduce((n, item) => n + item.size, 0) });
  }
  $('blank').hidden = true;
  map.hidden = false;
  split(tiles, 0, 0, 100, 100);
  select(tiles.find((item) => item.key === selected) || tiles[0]);
}

for (const button of document.querySelectorAll('[data-location]')) button.onclick = () => { selectedLocation = button.dataset.location; selected = null; render(); };
for (const button of document.querySelectorAll('[data-mode]')) button.onclick = () => { mode = button.dataset.mode; chosenMode = true; render(); };
const menu = $('menu');
menu.tipModel = { title: '메뉴', lines: ['클릭하면 메뉴를 엽니다.', '끌어서 위치를 옮깁니다.'] };
function showTip(target) {
  if (target === tipTarget) return;
  tipTarget = target;
  const model = target?.tipModel;
  api.send('tip', model ? { rect: { y: target.getBoundingClientRect().top }, model } : null);
}
document.addEventListener('pointerover', (event) => showTip(event.target.closest('.tipm')));
document.addEventListener('pointerout', (event) => showTip(event.relatedTarget?.closest?.('.tipm') ?? null));
let pointer = null;
let moved = false;
menu.onpointerdown = (event) => {
  if (event.button !== 0) return;
  pointer = [event.screenX, event.screenY]; moved = false;
  menu.setPointerCapture(event.pointerId);
};
menu.onpointermove = (event) => {
  if (!pointer || moved || Math.hypot(event.screenX - pointer[0], event.screenY - pointer[1]) < 5) return;
  moved = true;
  api.send('drag');
};
menu.onpointerup = menu.onpointercancel = () => { if (moved) api.send('drop'); pointer = null; };
menu.onclick = () => { if (!moved) api.send('menu'); moved = false; };

window.watchHitRects('.head button,#lockbtn,.panel', (rects) => api.send('hits', rects));
api.subscribe((next) => {
  if (next.type === 'lock') { if (next.state !== 'open') showTip(null); return; }
  // a newer release is out: a dot on the ☰ (installing is in its menu)
  if (next.type === 'update') { $('menu').classList.toggle('upd', !!next.version); return; }
  if (next.type) return;
  document.documentElement.style.setProperty('--font-scale', String(next.text / 100));
  state = next;
  render();
});
render();
