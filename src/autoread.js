// 자동 조회 (user 2026-12-01): when to read the storages again. Pure timing - the read itself is main.js refresh().
//  - every cfg.autoRead seconds (☰ 자동 조회: 5 · 10 · 15 · 30 · 60, default 60)
//  - never two reads within COOL_MS of the last one's start: auto / unlock requests are dropped quietly,
//    a manual one answers how long ago the last read was (main.js says "N초 전 조회했습니다")
//  - a read still running: every request is dropped (as before)
//  - resting: no game window, or the last read found the connector off / failing - no auto reads then (the app log
//    does not fill with failures). The game window coming back reads once at once; with the window there but the
//    connector still failing, one quiet try every REST_MS. A good read goes back to the chosen interval.
'use strict';

const INTERVALS = [5, 10, 15, 30, 60];
const DEFAULT = 60;
const COOL_MS = 5000;
const REST_MS = 60 * 1000;

const interval = (value) => INTERVALS.includes(Number(value)) ? Number(value) : DEFAULT;

// create({ read: (kind) => Promise<'ok' | 'off' | 'error'>, seconds: () => cfg.autoRead, game: () => bool,
//          paused?: () => bool, now?: () => ms })
// kind: 'start' | 'auto' | 'unlock' | 'manual' | 'recover'
function create(o) {
  const now = o.now || Date.now;
  let lastStart = -Infinity;
  let busy = false;
  let status = null;          // the last read's result
  let hadGame = null;
  let owed = false;           // the game window came back: one read, as soon as the cool-down allows

  const resting = () => !o.game() || status === 'off' || status === 'error';

  // -> { ran: true, status } | { ran: false, busy: true } | { ran: false, ago: ms }
  async function request(kind) {
    if (busy) return { ran: false, busy: true };
    const t = now();
    if (t - lastStart < COOL_MS) return { ran: false, ago: t - lastStart };
    busy = true;
    lastStart = t;
    try { status = await o.read(kind); } catch { status = 'error'; } finally { busy = false; }
    return { ran: true, status };
  }

  // once a second (main.js): the game window coming back, then the interval (or the slow quiet retry while resting)
  function tick() {
    const found = !!o.game();
    if (hadGame === false && found) owed = true;
    hadGame = found;
    if (!found) return null;
    if (owed && !busy && now() - lastStart >= COOL_MS) { owed = false; return request('recover'); }
    if (owed || o.paused?.()) return null;
    const due = resting() ? REST_MS : interval(o.seconds()) * 1000;
    return now() - lastStart >= due ? request('auto') : null;
  }

  return { request, tick, busy: () => busy, resting };
}

module.exports = { create, interval, INTERVALS, DEFAULT, COOL_MS, REST_MS };
