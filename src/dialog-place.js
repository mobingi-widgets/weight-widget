// dialog-place.js - where a dialog card opens (user 2026-12-01, the same in every overlay):
//  P1 the game window found -> the exact middle of the game window
//  P2 no game window, or it is minimized -> the middle of the primary monitor's work area
//  P3 a dialog opened from a dialog -> the middle of that parent dialog
// No stepping aside for our own overlays any more (clearOf); only kept inside the work area.
// (the same file in 숙제도우미 and 무게추 - app code, not src/shared)
'use strict';

const MARGIN = 10;

// center({ width, height }, anchor rect | null, area rect) -> { x, y, width, height }: in the middle of the anchor
// (the area when none), shrunk to the area and kept MARGIN inside it
function center(size, anchor, area, margin = MARGIN) {
  const c = anchor || area;
  const width = Math.max(1, Math.min(Math.round(size.width), area.width - 2 * margin));
  const height = Math.max(1, Math.min(Math.round(size.height), area.height - 2 * margin));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));
  return {
    x: clamp(Math.round(c.x + (c.width - width) / 2), area.x + margin, area.x + area.width - width - margin),
    y: clamp(Math.round(c.y + (c.height - height) / 2), area.y + margin, area.y + area.height - height - margin),
    width, height,
  };
}

// the work area a dialog over this anchor lives in: the anchor's monitor, else the primary one (P2)
function areaFor(anchor, scr = require('electron').screen) {
  return (anchor ? scr.getDisplayMatching(anchor) : scr.getPrimaryDisplay()).workArea;
}

module.exports = { center, areaFor, MARGIN };
