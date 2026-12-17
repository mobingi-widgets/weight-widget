'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readItems, catalog, indexDefaults, cleanOverrides } = require('../src/model');
const { parseItemName } = require('../src/item-name');
const raw = { DisplayName: '가상 재료', Category: 'Ingredient', Location: 'inventory', Count: 3 };

test('identical items add within the same storage location', () => {
  const items = readItems([raw, { ...raw, Count: 4 }, { ...raw, Location: 'account_storage' }]);
  assert.deepEqual(items.map((item) => item.count), [7, 3]);
  assert.equal(items[0].key, items[1].key);
});

test('zero override applies without replacing the system value', () => {
  const items = readItems([raw]);
  const defaults = indexDefaults([{ name: raw.DisplayName, category: raw.Category, weight: 0.2 }]);
  const key = items[0].key;
  assert.equal(catalog(defaults, items, cleanOverrides({ [key]: 0 }))[0].weight, 0);
  assert.equal(catalog(defaults, items, cleanOverrides({ [key]: -1 }))[0].weight, 0.2);
  assert.equal(catalog(indexDefaults([]), items, {})[0].weight, null);
  assert.equal(catalog(indexDefaults([]), [], cleanOverrides({ [key]: 0 }))[0].weight, 0);
});

test('Unity colors carry through with a plain search name and the existing override key', () => {
  const decorated = '<color="#FFC448">가상 <b>재료</b></color>';
  const items = readItems([{ ...raw, DisplayName: decorated }]);
  const defaults = indexDefaults([{ name: '가상 재료', category: raw.Category, weight: 0.2 }]);
  const key = JSON.stringify([raw.Category, decorated]);
  const [item] = catalog(defaults, items, cleanOverrides({ [key]: 0.3 }));
  assert.equal(item.name, '가상 재료');
  assert.equal(item.base, 0.2);
  assert.equal(item.weight, 0.3);
  assert.deepEqual(item.nameRuns, [{ text: '가상 ', color: '#ffc448' }, { text: '재료', color: '#ffc448' }]);
});

test('the imported DB treats both conflicting weights as zero and honors overrides', () => {
  const shipped = require('../src/weights.json').items;
  const defaults = indexDefaults(shipped);
  const conflicts = [
    ['봇 테스트용 아이템', 'QuickSlot'],
    ['싸움꾼 병아리 변신 달걀', 'Toy'],
  ];
  for (const [name, category] of conflicts) {
    const [item] = readItems([{ ...raw, DisplayName: '<color=#ffc448>' + name + '</color>', Category: category }]);
    assert.equal(catalog(defaults, [item], {})[0].weight, 0);
    const [overridden] = catalog(defaults, [item], cleanOverrides({ [item.key]: 0.25 }));
    assert.equal(overridden.base, 0);
    assert.equal(overridden.weight, 0.25);
  }
  // one of its two rows went with season 3 (12-17): no conflict any more
  assert.equal(defaults('Quest', '특제 얼음 딸기주스').weight, 0.5);
  // season 3: materials and equipment new in the client
  assert.equal(defaults('Ingredient', '흑철강괴').weight > 0, true);
  assert.equal(defaults('Ingredient', '철광석').weight, 0.1);
  assert.equal(defaults('Ingredient', '토마토').weight, 0.1);
  assert.equal(defaults('Quest', '토마토').weight, 0);
  assert.equal(defaults('Ingredient', '축복의 결정').weight, 0.02);
  assert.deepEqual(catalog(defaults, [], {}), []);
});

test('a categorized zero takes priority over a name-only fallback', () => {
  const defaults = indexDefaults([{ name: raw.DisplayName, weight: 0.2 },
    { name: raw.DisplayName, category: raw.Category, weight: 0 }]);
  assert.equal(catalog(defaults, readItems([raw]), {})[0].weight, 0);
});

test('non-color markup and unsupported color values are discarded', () => {
  assert.deepEqual(parseItemName('<color=rgb(1,2,3)><img src=x>재료</color>'), { name: '재료', nameRuns: null });
});
