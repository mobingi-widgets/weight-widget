'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readItems, catalog, cleanOverrides } = require('../src/model');
const { parseItemName } = require('../src/item-name');
const raw = { DisplayName: '가상 재료', Category: 'Ingredient', Location: 'inventory', Count: 3 };

test('identical items add within the same storage location', () => {
  const items = readItems([raw, { ...raw, Count: 4 }, { ...raw, Location: 'account_storage' }]);
  assert.deepEqual(items.map((item) => item.count), [7, 3]);
  assert.equal(items[0].key, items[1].key);
});

test('zero override applies without replacing the system value', () => {
  const items = readItems([raw]);
  const defaults = [{ name: raw.DisplayName, category: raw.Category, weight: 0.2 }];
  const key = items[0].key;
  assert.equal(catalog(defaults, items, cleanOverrides({ [key]: 0 }))[0].weight, 0);
  assert.equal(catalog(defaults, items, cleanOverrides({ [key]: -1 }))[0].weight, 0.2);
  assert.equal(catalog([], items, {})[0].weight, null);
  assert.equal(catalog([], [], cleanOverrides({ [key]: 0 }))[0].weight, 0);
});

test('Unity colors carry through with a plain search name and the existing override key', () => {
  const decorated = '<color="#FFC448">가상 <b>재료</b></color>';
  const items = readItems([{ ...raw, DisplayName: decorated }]);
  const defaults = [{ name: '가상 재료', weight: 0.2 }];
  const key = JSON.stringify([raw.Category, decorated]);
  const [item] = catalog(defaults, items, cleanOverrides({ [key]: 0.3 }));
  assert.equal(item.name, '가상 재료');
  assert.equal(item.base, 0.2);
  assert.equal(item.weight, 0.3);
  assert.deepEqual(item.nameRuns, [{ text: '가상 ', color: '#ffc448' }, { text: '재료', color: '#ffc448' }]);
});

test('non-color markup and unsupported color values are discarded', () => {
  assert.deepEqual(parseItemName('<color=rgb(1,2,3)><img src=x>재료</color>'), { name: '재료', nameRuns: null });
});
