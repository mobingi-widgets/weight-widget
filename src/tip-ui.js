'use strict';

const { BrowserWindow, screen } = require('electron');
const path = require('node:path');

function create({ overlay, zoom, text, prefs, under }) {
  const win = new BrowserWindow({ width: 120, height: 40, show: false, frame: false, transparent: true,
    backgroundColor: '#00000000', hasShadow: false, resizable: false, focusable: false, skipTaskbar: true,
    alwaysOnTop: true, title: '무게추 툴팁', webPreferences: prefs });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true);
  win.setOpacity(0);
  let anchor, model, size, ready;
  let seq = 0;

  function place() {
    if (win.isDestroyed()) return;
    if (!anchor || !size || overlay.isDestroyed() || !overlay.isVisible()) { win.setOpacity(0); return; }
    const bounds = overlay.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    const z = zoom();
    const width = Math.min(area.width, Math.ceil(size.w * z));
    const height = Math.min(area.height, Math.ceil(size.h * z));
    const left = bounds.x - width - 6;
    const right = bounds.x + bounds.width + 6;
    const x = Math.max(area.x, Math.min(left >= area.x ? left : right, area.x + area.width - width));
    const y = Math.max(area.y, Math.min(Math.round(bounds.y + anchor.y * z), area.y + area.height - height));
    win.setBounds({ x, y, width, height });
    if (!win.isVisible()) win.showInactive();
    win.moveTop();
    win.setOpacity(1);
    under();
  }

  function send() {
    if (!ready || !model || win.isDestroyed()) return;
    win.webContents.setZoomFactor(zoom());
    win.webContents.send('weight-state', { type: 'tip', model, seq, text: text() });
  }
  function show(request) {
    anchor = request?.rect;
    model = request?.model;
    size = null;
    seq += 1;
    place();
    send();
  }
  win.webContents.once('did-finish-load', () => { ready = true; send(); });
  win.loadFile(path.join(__dirname, 'tip.html'));
  return { show, place, window: () => win, measure(sender, response) {
    if (sender !== win.webContents || !anchor || response?.seq !== seq ||
        ![response.w, response.h].every((n) => Number.isFinite(n) && n > 0)) return;
    size = response;
    place();
  } };
}

module.exports = { create };
