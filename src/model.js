'use strict';

const { parseItemName } = require('./item-name');
const locations = ['inventory', 'character_storage', 'account_storage'];
const validWeight = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1e9;
const itemKey = (category, name) => JSON.stringify([category, name]);
const comparableName = (name) => name.normalize('NFC').replace(/\s+/g, '');

function readItems(rows) {
  if (!Array.isArray(rows)) throw new Error('unexpected item response');
  const items = new Map();
  for (const row of rows) {
    if (!locations.includes(row?.Location) || typeof row.DisplayName !== 'string' || !row.DisplayName.trim()
        || typeof row.Category !== 'string' || !Number.isSafeInteger(row.Count) || row.Count <= 0) continue;
    const key = itemKey(row.Category, row.DisplayName);
    const id = JSON.stringify([row.Location, key]);
    const prior = items.get(id);
    if (prior) prior.count += row.Count;
    else {
      const display = parseItemName(row.DisplayName);
      if (!display.name.trim()) continue;
      items.set(id, { key, ...display, category: row.Category,
        label: row.CategoryDisplayName || row.Category, location: row.Location, count: row.Count });
    }
  }
  if (rows.length && !items.size) throw new Error('no recognized item rows');
  return [...items.values()];
}

function catalog(defaults, items, overrides) {
  const all = new Map();
  const byName = new Map();
  for (const row of defaults) {
    if (!validWeight(row.weight)) continue;
    if (!row.category) {
      byName.set(comparableName(row.name), row.weight);
      continue;
    }
    all.set(itemKey(row.category, row.name), {
      name: row.name, category: row.category, label: row.label || row.category, base: row.weight,
    });
  }
  for (const key of Object.keys(overrides)) {
    if (!all.has(key)) {
      const [category, rawName] = JSON.parse(key);
      const display = parseItemName(rawName);
      all.set(key, { ...display, category, label: category, base: byName.get(comparableName(display.name)) ?? null });
    }
  }
  for (const { key, name, nameRuns, category, label } of items) {
    all.set(key, { name, nameRuns, category, label, base: all.get(key)?.base ?? byName.get(comparableName(name)) ?? null });
  }
  return [...all].map(([key, row]) => {
    const custom = overrides[key] ?? null;
    return { ...row, key, custom, weight: custom ?? row.base };
  }).sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.category.localeCompare(b.category));
}

function cleanOverrides(object) {
  const result = Object.create(null);
  for (const [key, value] of Object.entries(object ?? {})) {
    if (!validWeight(value)) continue;
    let parts;
    try { parts = JSON.parse(key); } catch { continue; }
    if (Array.isArray(parts) && parts.length === 2 && parts.every((part) => typeof part === 'string' && part.length)) {
      result[itemKey(...parts)] = value;
    }
  }
  return result;
}

module.exports = { readItems, catalog, cleanOverrides, validWeight };
