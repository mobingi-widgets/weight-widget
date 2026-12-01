// agent-commands.js - 무게추's commands on the AI agent channel (user 2026-12-02; common contract:
// docs/agent-channel-design.md - the server · tokens · audit · common commands are shared/agent.js). No paid commands: the
// app's only game calls are its two free reads (get_items · get_inventory).
//
// - read: summary · items (the last read - a storage's stock is the user's own data, the agent asked for it)
// - free: refresh (the app's cool-down rule as it is - autoread.js) · autoread (☰ 자동 조회)
// - not here: the weight dictionary (weights.json) and the user's own weights (설정 창 - the person's)
'use strict';

const LOCATIONS = { inventory: '인벤토리', character_storage: '내 창고', account_storage: '계정창고' };

class AgentError extends Error {
  constructor(code, message, extra = {}) { super(message); Object.assign(this, { code, extra }); }
}
let failWith = (code, message, extra) => new AgentError(code, message, extra);
const fail = (code, message, extra) => { throw failWith(code, message, extra); };
const round = (n) => (n == null ? null : Math.round(n * 100) / 100);

// deps:
//   state() -> { phase: loading|ready|off|error, error, items: [{ key, name, category, label, location, count }],
//                inventory: { current, max } | null, updatedAt }
//   weights() -> Map key -> weight | null (the catalog: the user's or the dictionary's)
//   read() -> Promise<{ ran, status?, ago? }> (autoread.js request('manual'))
//   intervals: [5, 10, 15, 30, 60]; autoRead() -> seconds; setAutoRead(sec)
function create(deps) {
  if (deps.fail) failWith = deps.fail;
  const ready = () => {
    const s = deps.state();
    if (!s.updatedAt) fail('not_now', s.error || '아직 보관처를 조회하지 못했습니다. refresh를 먼저 부르세요.', { phase: s.phase });
    return s;
  };
  const rowsOf = (s, location) => {
    const w = deps.weights();
    return s.items.filter((i) => !location || i.location === location).map((i) => {
      const unit = w.get(i.key) ?? null;
      return { name: i.name, category: i.label || i.category, location: LOCATIONS[i.location] ?? i.location, count: i.count,
        unitWeight: round(unit), totalWeight: unit == null ? null : round(unit * i.count) };
    });
  };
  const locationOf = (v) => {
    if (v === undefined) return undefined;
    const key = Object.keys(LOCATIONS).find((k) => k === v || LOCATIONS[k] === v);
    if (!key) fail('bad_args', 'location은 inventory · character_storage · account_storage(인벤토리 · 내 창고 · 계정창고)입니다.');
    return key;
  };

  return [
    { name: 'summary', kind: 'read', summary: '가방 무게 · 보관처별 합계 · 미집계 · 조회 시각(마지막 조회 결과)',
      returns: '{ readAt, bag: { current, max, percent }, locations: { 인벤토리: { items, count, knownWeight }, … }, unaccounted }',
      notes: ['unaccounted = 가방 무게 중 아이템으로 설명되지 않는 부분(커넥터가 못 읽는 장비 등)'],
      handler: () => {
        const s = ready();
        const locations = {};
        for (const key of Object.keys(LOCATIONS)) {
          const rows = rowsOf(s, key);
          locations[LOCATIONS[key]] = { items: rows.length, count: rows.reduce((n, r) => n + r.count, 0),
            knownWeight: round(rows.reduce((n, r) => n + (r.totalWeight ?? 0), 0)) };
        }
        const bag = s.inventory ? { current: round(s.inventory.current), max: round(s.inventory.max),
          percent: s.inventory.max ? Math.round((s.inventory.current / s.inventory.max) * 1000) / 10 : null } : null;
        return { readAt: new Date(s.updatedAt).toISOString(), phase: s.phase, bag, locations,
          unaccounted: bag ? round(Math.max(0, bag.current - locations[LOCATIONS.inventory].knownWeight)) : null };
      } },
    { name: 'items', kind: 'read', summary: '보관처의 아이템: 이름 · 분류 · 개수 · 개당 무게 · 합계 무게(마지막 조회 결과)',
      args: [{ name: 'location', type: 'string', doc: 'inventory · character_storage · account_storage(없으면 전부)' },
        { name: 'by', type: 'string', enum: ['weight', 'count'], doc: '정렬(기본 weight)' }, { name: 'n', type: 'number', doc: '앞 N개' }],
      returns: '{ readAt, items: [{ name, category, location, count, unitWeight, totalWeight }] }',
      notes: ['보관처 재고는 사용자 데이터 — 필요한 만큼만 읽기', '무게를 모르는 아이템은 unitWeight null'],
      handler: (args) => {
        const s = ready();
        const by = args.by ?? 'weight';
        const rows = rowsOf(s, locationOf(args.location))
          .sort((a, b) => (by === 'count' ? b.count - a.count : (b.totalWeight ?? -1) - (a.totalWeight ?? -1)) || a.name.localeCompare(b.name, 'ko'));
        const n = args.n === undefined ? rows.length : Math.max(0, Math.floor(Number(args.n)) || 0);
        return { readAt: new Date(s.updatedAt).toISOString(), total: rows.length, items: rows.slice(0, n) };
      } },
    { name: 'refresh', kind: 'free', summary: '지금 다시 조회(무료 조회 둘) — 직전 조회 5초 안이면 하지 않음',
      returns: '{ status: ok|off|error, readAt } | { coolDown: n초 }',
      handler: async () => {
        const r = await deps.read();
        if (r.ago !== undefined) return { coolDown: Math.max(1, Math.round(r.ago / 1000)), readAt: deps.state().updatedAt ? new Date(deps.state().updatedAt).toISOString() : null };
        const s = deps.state();
        if (r.status !== 'ok') fail('not_now', s.error || '보관처를 조회하지 못했습니다.', { status: r.status });
        return { status: 'ok', readAt: s.updatedAt ? new Date(s.updatedAt).toISOString() : null };
      } },
    { name: 'autoread', kind: 'free', summary: '자동 조회 간격(☰ 자동 조회와 같음)',
      args: [{ name: 'seconds', type: 'number', required: true, enum: deps.intervals }], returns: '{ seconds }',
      handler: (args) => {
        const sec = Number(args.seconds);
        if (!deps.intervals.includes(sec)) fail('bad_args', `seconds는 ${deps.intervals.join(' · ')} 중 하나입니다.`);
        deps.setAutoRead(sec);
        return { seconds: deps.autoRead() };
      } },
  ];
}

module.exports = { create, AgentError, LOCATIONS };
