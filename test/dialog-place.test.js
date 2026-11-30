// dialog-place.js (user 2026-12-01, every overlay alike): a dialog card opens in the exact middle of the game window
// (P1), of the primary monitor without one or with it minimized (P2), of its parent dialog (P3) - kept inside the work
// area, never stepping aside for our own overlays. Stand-in screens, no Electron. Points in DIP.

const suite = require('./lib/check')();
const check = (what, cond, extra) => suite.check(what, cond, extra === undefined ? '' : JSON.stringify(extra));
const { center, areaFor } = require('../src/dialog-place');

const primary = { x: 0, y: 0, width: 1920, height: 1040 };
const second = { x: 1920, y: 0, width: 2560, height: 1400 };
const scr = {
  getPrimaryDisplay: () => ({ workArea: primary }),
  getDisplayMatching: (r) => ({ workArea: r.x >= 1920 ? second : primary }),
};
const mid = (r) => [r.x + r.width / 2, r.y + r.height / 2];

// P1: the game window's middle, both ways (no more a third / a quarter down)
const game = { x: 100, y: 80, width: 1600, height: 900 };
let r = center({ width: 340, height: 140 }, game, areaFor(game, scr));
check('P1: the exact middle of the game window', JSON.stringify(mid(r)) === JSON.stringify(mid(game)), r);
check('P1: the size kept', r.width === 340 && r.height === 140, r);

// P1 on the second monitor
const game2 = { x: 2000, y: 100, width: 1280, height: 720 };
r = center({ width: 700, height: 560 }, game2, areaFor(game2, scr));
check('P1 on another monitor: its middle there', JSON.stringify(mid(r)) === JSON.stringify(mid(game2)), r);

// P2: no game (or minimized - main.js hands null): the primary monitor's work area
r = center({ width: 340, height: 140 }, null, areaFor(null, scr));
check('P2: the middle of the primary work area', JSON.stringify(mid(r)) === JSON.stringify(mid(primary)), r);

// P3: over a parent dialog
const parent = { x: 610, y: 240, width: 700, height: 560 };
r = center({ width: 340, height: 160 }, parent, areaFor(parent, scr));
check('P3: the middle of the parent dialog', JSON.stringify(mid(r)) === JSON.stringify(mid(parent)), r);

// kept inside: a game window hanging off the screen, a card bigger than the area
r = center({ width: 700, height: 560 }, { x: -900, y: 700, width: 1000, height: 600 }, primary);
check('a game half off the screen: the card stays 10 inside the work area', r.x === 10 && r.y + r.height === primary.height - 10, r);
r = center({ width: 3000, height: 2000 }, game, primary);
check('a card bigger than the area: shrunk to it, 10 inside', r.width === 1900 && r.height === 1020 && r.x === 10 && r.y === 10, r);

// fractions (zoom) come back whole
r = center({ width: 340 * 1.25, height: 141.6 }, game, primary);
check('whole pixels', [r.x, r.y, r.width, r.height].every(Number.isInteger), r);

process.exitCode = suite.done() ? 0 : 1;
