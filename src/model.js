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

function indexDefaults(defaults) {
  const byCategory = new Map();
  const byName = new Map();
  for (const row of defaults) {
    if (row.weight !== null && !validWeight(row.weight)) continue;
    const name = comparableName(row.name);
    if (!row.category) {
      byName.set(name, row);
      continue;
    }
    byCategory.set(itemKey(row.category, name), row);
  }
  return (category, name) => {
    const normalized = comparableName(name);
    // A categorized row with a null weight is an explicit conflict.
    // Look up the row before reading the weight so the fallback cannot fill it.
    return byCategory.get(itemKey(category, normalized)) ?? byName.get(normalized);
  };
}

function catalog(defaultFor, items, overrides) {
  const all = new Map();
  for (const key of Object.keys(overrides)) {
    const [category, rawName] = JSON.parse(key);
    const display = parseItemName(rawName);
    all.set(key, { ...display, category });
  }
  for (const { key, name, nameRuns, category, label } of items) {
    all.set(key, { name, nameRuns, category, label });
  }
  return [...all].map(([key, row]) => {
    const defaults = defaultFor(row.category, row.name);
    const base = defaults?.weight ?? null;
    const custom = overrides[key] ?? null;
    return { ...row, key, label: row.label || defaults?.label || row.category, base, custom, weight: custom ?? base };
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

module.exports = { readItems, indexDefaults, catalog, cleanOverrides, validWeight };
