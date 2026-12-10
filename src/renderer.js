'use strict';

const api = window.weightWidget;
const $ = (id) => document.getElementById(id);
const map = $('map');
let laidOut = null;                // the map size the tiles were last cut for (render)
const format = Intl.NumberFormat('ko-KR', { maximumFractionDigits: 3 });
const percent = Intl.NumberFormat('ko-KR', { style: 'percent', maximumFractionDigits: 1 });
let state = { phase: 'loading', items: [], weights: [] };
let selectedLocation = 'inventory';
let mode = 'weight';
let chosenMode = false;
let selected = null;
// 그 외 N종 clicked (user 2026-11-30): the treemap redrawn with that group only - depth 1 = items 36-70 and its own
// 그 외 for the rest, and so on; "‹ 전체" by the total goes back to the top
const PER = 35;
let depth = 0;
let tipTarget = null;

function tipModel(item) {
  if (item.key === 'rest') return { title: item.name, lines: ['클릭하여 자세히 보기'] };
  if (item.key === 'unaccounted') {
    return { title: '미집계', rows: [['무게', format.format(item.size)]], lines: ['- AI 커넥터 조회 불가 아이템', '- 장비/룬/보석 등'] };
  }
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
}

function tile(item, x, y, w, h) {
  const button = document.createElement('button');
  button.className = 'tile tipm';
  button.dataset.key = item.key;
  button.dataset.group = item.key === 'unaccounted' ? 'unaccounted' : item.extra ? 'other' : item.category.split('_')[0];
  Object.assign(button.style, { left: x+'%', top: y+'%', width: w+'%', height: h+'%' });
  const name = document.createElement('span');
  name.className = 'nm';
  paintItemName(name, item);
  button.append(name);
  // the measure the tiles are sized by, big, under the name; the other one small in brackets where the tile has room
  // (user 2026-11-30): a line of its own above the name when the tile is tall enough, else after the name when the
  // name still fits whole, else after the big value, else left out - never at the cost of the name. ☰ 칸 표시 turns
  // either off; none where there is none (a weight not known, the 미집계 count)
  const shown = (kind) => state.tileShow?.[kind] !== false;
  const main = mode === 'count' ? item.cnt : item.wgt;
  const aux = mode === 'count' ? item.wgt : item.cnt;
  const value = document.createElement('span');
  value.className = 'big';
  if (main != null && shown(mode)) {
    value.textContent = format.format(main) + (mode === 'count' ? '개' : '');
    button.append(value);
  }
  button.tipModel = tipModel(item);
  button.setAttribute('aria-label', item.name + ' · ' + value.textContent);
  button.onclick = () => { if (item.key === 'rest') { depth += 1; selected = null; render(); } else select(item); };
  map.append(button);
  if (aux != null && shown(mode === 'count' ? 'weight' : 'count')) placeAux(button, name, value, '(' + format.format(aux) + ')');
}

// the small bracketed value: the first place it fits, measured on the drawn tile
function placeAux(button, name, value, text) {
  const make = () => { const e = document.createElement('span'); e.className = 'aux'; e.textContent = text; return e; };
  // 1. its own line above the name, when the tile is tall enough for every line
  const line = make();
  button.insertBefore(line, name);
  // (the lines sit at the bottom, so what does not fit spills over the top - scrollHeight does not count that side)
  const kids = [...button.children];
  const needed = kids.reduce((n, e) => n + e.offsetHeight, 0) + 2 * (kids.length - 1);
  if (needed + 4 <= button.clientHeight) return;
  line.remove();
  // 2. after the name, when the name still shows whole (no "…")
  const after = make();
  name.append(after);
  if (name.scrollWidth <= name.clientWidth + 1) return;      // (+1: sub-pixel widths)
  after.remove();
  // 3. after the big value, when it fits there
  if (value.isConnected) {
    const tail = make();
    value.append(tail);
    if (value.scrollWidth <= value.clientWidth + 1) return;
    tail.remove();
  }
  // 4. nowhere: left out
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

// 잠금 때 작게: the bag as current / max %, each storage as the weight of its known items (the connector gives no
// storage capacity); not read yet: dim "—"
function renderMini(weights) {
  const known = (loc) => state.items.filter((i) => i.location === loc)
    .reduce((n, i) => n + (weights.get(i.key) ?? 0) * i.count, 0);
  const rows = [];
  for (const cell of document.querySelectorAll('#mini .cell')) {
    const loc = cell.dataset.mini;
    let text = '—';
    if (state.updatedAt && loc === 'inventory' && state.inventory) text = percent.format(state.inventory.current / state.inventory.max);
    else if (state.updatedAt && loc !== 'inventory') text = format.format(known(loc));
    cell.querySelector('b').textContent = text;
    cell.classList.toggle('none', text === '—');
    rows.push([{ inventory: '인벤토리', character_storage: '내 창고', account_storage: '계정창고' }[loc], text]);
  }
  // the connector not answering: the small broken plug and "커넥터 연결 끊김" instead of the numbers, why in the tooltip
  const lost = state.phase === 'off' || state.phase === 'error';
  $('mini').classList.toggle('lost', lost);
  $('mini').tipModel = lost ? { title: 'AI 커넥터 연결 끊김', lines: [state.error || ''] }
    : { title: '무게추', rows, lines: ['인벤토리: 현재 / 최대 무게', '창고: 확인된 무게 합계'] };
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
  renderMini(weights);
  $('offline').hidden = true;
  document.body.classList.remove('offline');
  showTip(null);
  map.replaceChildren();
  if (!state.updatedAt) {
    $('total').textContent = '—';
    $('total').tipModel = { title: 'AI 커넥터', lines: [state.phase === 'loading' ? '보관처를 조회합니다.' : state.error || ''] };
    if (state.phase === 'off' || state.phase === 'error') offline();
    else empty('…', '조회 중', ['AI 커넥터에서 보관처를 읽습니다.']);
    return;
  }

  const ranked = items.map((item) => ({ ...item, size: mode === 'count' ? item.count : (item.weight ?? 0) * item.count,
    cnt: item.count, wgt: item.weight == null ? null : item.weight * item.count }))
    .filter((item) => item.size > 0).sort((a, b) => b.size - a.size || a.name.localeCompare(b.name, 'ko'));
  const total = ranked.reduce((sum, item) => sum + item.size, 0);
  if (depth * PER >= ranked.length) depth = 0;            // (fewer items since - the group is gone)
  const shown = ranked.slice(depth * PER);                // this level: the group zoomed into (all at the top)
  const shownTotal = depth ? shown.reduce((sum, item) => sum + item.size, 0) : total;
  $('total').textContent = format.format(shownTotal) + (mode === 'count' ? '개' : '');
  $('total').tipModel = depth ? { title: `그 외 ${shown.length}종 합계` }
    : mode === 'count' ? { title: '보관처 수량 합계' }
      : { title: '확인된 무게 합계', lines: ['개당 무게를 확인한 품목만 합산합니다.'] };
  $('up').hidden = !depth;
  if (!ranked.length) {
    selected = null;
    api.send('select', null);
    if (!items.length) empty('—', '빈 보관처', ['조회된 아이템이 없습니다.']);
    else empty('—', '표시할 무게 없음', ['수량 탭에서 아이템을 확인합니다.']);
    return;
  }

  let tiles = shown.slice(0, PER);
  if (shown.length > tiles.length) {
    const rest = shown.slice(tiles.length);
    const known = rest.filter((item) => item.wgt != null);
    tiles.push({ key: 'rest', extra: true, name: '그 외 ' + rest.length + '종', size: rest.reduce((n, item) => n + item.size, 0),
      cnt: rest.reduce((n, item) => n + item.cnt, 0), wgt: known.length ? known.reduce((n, item) => n + item.wgt, 0) : null });
  }
  // the bag's weight no item explains (user 2026-11-30): a tile of its own, among the others by its size
  const unaccounted = !depth && mode === 'weight' && selectedLocation === 'inventory' && state.inventory ? state.inventory.current - total : 0;
  if (unaccounted > 0.001) {
    tiles = [...tiles, { key: 'unaccounted', extra: true, name: '미집계', size: unaccounted, cnt: null, wgt: unaccounted }].sort((a, b) => b.size - a.size);
  }
  $('blank').hidden = true;
  map.hidden = false;
  // 잠금 때 작게 hides #root: no size to split by (every cut would go one way - one row, user 12-10); drawn when it shows
  if (!map.clientWidth || !map.clientHeight) { laidOut = null; return; }
  laidOut = map.clientWidth + 'x' + map.clientHeight;
  split(tiles, 0, 0, 100, 100);
  select(tiles.find((item) => item.key === selected) || tiles[0]);
}
// the map's size changed since the tiles were cut (back from 잠금 때 작게, a new width): cut again
new ResizeObserver(() => {
  if (!state.updatedAt || map.hidden || !map.clientWidth || !map.clientHeight) return;
  if (laidOut === map.clientWidth + 'x' + map.clientHeight) return;
  render();
}).observe(map);

for (const button of document.querySelectorAll('[data-location]')) button.onclick = () => { selectedLocation = button.dataset.location; selected = null; depth = 0; render(); };
for (const button of document.querySelectorAll('[data-mode]')) button.onclick = () => { mode = button.dataset.mode; chosenMode = true; depth = 0; render(); };
$('up').onclick = () => { depth = 0; selected = null; render(); };
$('up').tipModel = { title: '전체 보기' };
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

window.watchHitRects('.head button,#lockbtn,.panel,#mini:not([hidden])', (rects) => api.send('hits', rects));
api.subscribe((next) => {
  if (next.type === 'lock') { if (next.state !== 'open') showTip(null); return; }
  // a newer release is out: a dot on the ☰ (installing is in its menu)
  if (next.type === 'update') { $('menu').classList.toggle('upd', !!next.version); return; }
  // 잠금 때 작게 on/off (main.js: locked with the option on) - the window is resized there
  if (next.type === 'mini') {
    document.body.classList.toggle('mini', !!next.on);
    $('mini').hidden = !next.on;
    showTip(null);
    if (!next.on) render();           // reads while it was small left the map uncut (render above)
    return;
  }
  if (next.type) return;
  document.documentElement.style.setProperty('--font-scale', String(next.text / 100));
  state = next;
  render();
});
render();
