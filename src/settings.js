'use strict';

const api = window.weightWidget;
const $ = (id) => document.getElementById(id);
const format = Intl.NumberFormat('ko-KR', { maximumFractionDigits: 9 });
let rows = [];
let selected = null;
let initialized = false;
let saving = false;

const showWeight = (weight) => weight === null ? '미확인' : format.format(weight);
function list() {
  const search = $('search').value.trim().toLocaleLowerCase('ko');
  const items = $('items');
  const top = items.scrollTop;
  items.replaceChildren();
  for (const row of rows.filter((item) => item.name.toLocaleLowerCase('ko').includes(search))) {
    const button = document.createElement('button');
    button.type = 'button';
    const name = document.createElement('span');
    paintItemName(name, row);
    button.setAttribute('aria-pressed', String(row.key === selected));
    const badge = document.createElement('small');
    badge.textContent = row.custom !== null ? '보정' : row.label;
    button.append(name, badge);
    button.onclick = () => { selected = row.key; list(); edit(); $('weight').focus(); };
    items.append(button);
  }
  if (!items.children.length) items.textContent = search ? '검색 결과 없음' : '조회된 아이템이 없습니다.';
  items.scrollTop = top;
}

function edit() {
  const row = rows.find((item) => item.key === selected);
  paintItemName($('name'), row ?? { name: '아이템을 선택하세요' });
  $('base').textContent = row ? showWeight(row.base) : '—';
  $('active').textContent = row ? showWeight(row.weight) + (row.custom === null ? '' : ' · 사용자 입력') : '—';
  $('weight').value = row?.custom ?? '';
  $('weight').placeholder = row?.base ?? '';
  $('weight').disabled = $('save').disabled = !row || saving;
  $('reset').disabled = !row || row.custom === null || saving;
  $('status').textContent = '';
}

async function apply(value) {
  if (!selected || saving) return;
  saving = true;
  $('weight').disabled = $('save').disabled = $('reset').disabled = true;
  let ok = false;
  try { ({ ok } = await api.edit(selected, value)); } catch { /* the window may be closing */ }
  saving = false;
  edit();
  $('status').textContent = ok ? (value === null ? '기본값으로 복원했습니다.' : '저장했습니다.') : '무게를 저장하지 못했습니다.';
}

$('search').oninput = list;
$('edit').onsubmit = (event) => { event.preventDefault(); void apply($('weight').valueAsNumber); };
$('reset').onclick = () => void apply(null);
$('done').onclick = () => api.send('close');
api.subscribe((state) => {
  rows = state.weights;
  if (!initialized) { selected = state.selected ?? rows[0]?.key; initialized = true; }
  list();
  if (saving || document.activeElement !== $('weight')) edit();
});
