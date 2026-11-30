'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

const smoke = process.env.WEIGHT_WIDGET_SMOKE;
if (smoke) require('./shared/offscreen').install();
const { app, BrowserWindow, screen, ipcMain, Tray, nativeImage } = require('electron');
const ctxmenu = require('./shared/ctxmenu');
const dockLib = require('./shared/dock');
const hitpoll = require('./shared/hitpoll');
const cardwin = require('./shared/cardwin');
const consent = require('./shared/consent');
const toastLib = require('./shared/toast-ui');
const applogLib = require('./shared/applog');
const applogUiLib = require('./shared/applog-ui');
const lockLib = require('./shared/lock');
const tipLib = require('./tip-ui');
const { create: createDragKeys } = require('./shared/dragkeys');
const { catalog, indexDefaults, cleanOverrides, validWeight } = require('./model');
const { snapshot } = require('./connector');
const defaults = indexDefaults(require('./weights.json').items);

app.setName('weight-widget-dev');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
if (smoke) app.setPath('userData', path.dirname(smoke));

const WIDTH = 388;
const HEIGHT = 346;
const SCALE = { min: 70, max: 150, step: 10 };
const TEXT = { min: 80, max: 150, step: 10 };
const stepped = (value, range, fallback = 100) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= range.min && n <= range.max && n % range.step === 0 ? n : fallback;
};
let win, settings, tray, tracker, hit, dock, menu, tip, toast, applog, logUi, lock;
let layerTimer;
let game = { found: false };
let cfg = {};
let interactive = false;
let overlayZoom = 1;
let overlayReady = false;
let hidden = false;
let overrides = Object.create(null);
let state = { phase: 'loading', items: [], inventory: null };
let selection = null;
let pending = false;

const keys = createDragKeys({ send: (on) => {
  if (tracker?.stdin.writable) tracker.stdin.write(on ? 'keys on\n' : 'keys off\n');
} });
const modal = () => settings && !settings.isDestroyed();
const overlayRects = () => win?.isVisible() ? [win.getBounds()] : [];
const scale = () => cfg.scale / 100;
const prefs = () => ({ preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false });
const safePage = (window) => {
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
};
const file = (name) => path.join(app.getPath('userData'), name);
function load(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}
function save(name, contents) {
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(file(name + '.tmp'), JSON.stringify(contents, null, 2), 'utf8');
  fs.renameSync(file(name + '.tmp'), file(name));
}

function saveCfg(patch) {
  const next = { ...cfg, ...patch };
  save('overlay.json', next);
  cfg = next;
}

function logLine(level, messageText, detail) {
  try { return applog?.log(level, '무게추', messageText, detail); } catch { return null; }
}

function openLog(id) {
  logUi ??= applogUiLib.create({ log: applog, title: '무게추', zoom: scale, near: gameRect, avoid: overlayRects });
  logUi.open(id);
}

function askNotice(mode) {
  return consent.ask({ dir: __dirname, title: '무게추 — 이용 안내', mode, zoom: scale(),
    near: gameRect, avoid: overlayRects, seen: cfg.notice || 0 });
}

function raiseDialogs() {
  if (modal() && settings.isVisible()) settings.moveTop();
  consent.keepTop();
  logUi?.keepTop();
}

function raise() {
  if (!win?.isVisible() || menu?.isOpen()) return;
  for (const window of [win, tip?.window(), toast?.window()]) if (window?.isVisible()) window.moveTop();
  raiseDialogs();
}

function gameRect() {
  if (!game.found || game.minimized || !game.rect || game.rect[2] < 1 || game.rect[3] < 1) return null;
  const [x, y, width, height] = game.rect;
  return screen.screenToDipRect(null, { x, y, width, height });
}

function place() {
  if (!win || win.isDestroyed() || dock?.active()) return;
  const g = gameRect();
  if (hidden || (game.found && game.minimized && !modal() && !menu?.isOpen())) {
    win.hide();
    tip?.show(null);
    toast?.place();
    return;
  }
  const area = g ? screen.getDisplayMatching(g).workArea : screen.getPrimaryDisplay().workArea;
  const zoom = Math.min(scale(), area.width / WIDTH, area.height / HEIGHT);
  if (zoom !== overlayZoom) {
    overlayZoom = zoom;
    win.webContents.setZoomFactor(zoom);
  }
  const width = Math.round(WIDTH * zoom);
  const height = Math.round(HEIGHT * zoom);
  let x = cfg.appPos?.x ?? area.x + area.width - width - 28;
  let y = cfg.appPos?.y ?? area.y + 52;
  if (g) {
    const gap = cfg.m ?? 14;
    x = cfg.dock === 'left' ? g.x + gap
      : cfg.dock === 'right' || !Object.hasOwn(cfg, 'dock') ? g.x + g.width - width - gap
        : g.x + g.width * (cfg.cx ?? 0.5) - width / 2;
    y = cfg.dock === 'top' ? g.y + gap : cfg.dock === 'bottom' ? g.y + g.height - height - gap
      : g.y + g.height * (cfg.fy ?? 0.07);
  }
  x = Math.round(Math.min(Math.max(x, area.x), area.x + area.width - width));
  y = Math.round(Math.min(Math.max(y, area.y), area.y + area.height - height));
  win.setBounds({ x, y, width, height });
  if (!win.isVisible() && overlayReady) win.showInactive();
  tip?.place();
  toast?.place();
}

function message(window, payload) {
  if (window && !window.isDestroyed()) window.webContents.send('weight-state', payload);
}
function publishState() {
  const rows = catalog(defaults, state.items, overrides);
  message(win, { ...state, weights: rows, text: cfg.text });
  message(settings, { weights: rows, selected: selection });
}

// what the overlay's tooltip says for a failed read (connector.js statuses)
function connectorText(error) {
  switch (error.status) {
    case 'off': return error.reason === 'game_off' ? '마비노기 모바일이 꺼져 있습니다.' : '게임 설정의 ‘MM AI 에이전트 활성화’가 꺼져 있습니다.';
    case 'noexe': return 'MabinogiMobile_CLI.exe를 찾지 못했습니다.';
    case 'blocked': return '게임에 AI 에이전트 확인 창이 떠 있습니다.';
    case 'timeout': return 'AI 커넥터가 제때 답하지 않았습니다.';
    default: return 'AI 커넥터의 응답을 읽을 수 없습니다.';
  }
}

async function refresh(manual = false) {
  if (pending) return;
  pending = true;
  state = { ...state, phase: 'loading', error: null };
  publishState();
  try {
    const next = await snapshot();
    state = { ...next, phase: 'ready', updatedAt: Date.now() };
    const entry = logLine('info', '보관처를 조회했습니다');
    if (manual) toast?.notify({ text: '보관처를 조회했습니다', level: 'info', log: entry?.id });
  } catch (error) {
    // the connector off (exit 5) is quiet: a dim mark, why in its tooltip, one info line in the log - no "!"
    const off = error.status === 'off';
    state = { ...state, phase: off ? 'off' : 'error', error: connectorText(error) };
    logLine(off ? 'info' : 'warn', '보관처를 조회하지 못했습니다', `${error.status || 'bad'} · ${error.message}`);
  } finally {
    pending = false;
    publishState();
  }
}

function startTracker() {
  tracker = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', path.join(__dirname, 'gamewin.ps1'), '-Owner', String(process.pid)],
  { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  tracker.stdin.on('error', () => {});
  tracker.on('error', () => {});
  createInterface({ input: tracker.stdout }).on('line', (line) => {
    let next;
    try { next = JSON.parse(line); } catch { return; }
    if (next.type === 'keys') { keys.feed(next); return; }
    game = next;
    place();
  });
  tracker.on('exit', () => { game = { found: false }; place(); });
}

function settingsPlacement() {
  const area = screen.getDisplayMatching(win.getBounds()).workArea;
  const { l, r, t, b } = cardwin.MARGIN;
  const zoom = Math.min(scale(), area.width / (590 + l + r), area.height / (430 + t + b));
  const width = Math.round(590 * zoom);
  const height = Math.round(430 * zoom);
  return { zoom, bounds: cardwin.toWindow({
    x: area.x + Math.round((area.width - width) / 2),
    y: area.y + Math.round(Math.max(t * zoom, (area.height - height) / 3)),
    width, height,
  }, zoom) };
}

function placeSettings() {
  if (!modal()) return;
  const { zoom, bounds } = settingsPlacement();
  settings.webContents.setZoomFactor(zoom);
  settings.setBounds(bounds);
}

function openSettings() {
  tip?.show(null);
  if (modal()) { settings.focus(); publishState(); return; }
  const managed = settingsPlacement().bounds;
  settings = new BrowserWindow({ ...managed, backgroundColor: '#00000000', show: false, frame: false, transparent: true,
    hasShadow: false, resizable: false, skipTaskbar: true, alwaysOnTop: true, parent: win, modal: true,
    title: '무게추 · 아이템 무게 설정', webPreferences: prefs() });
  const card = settings;
  if (smoke) card.webContents.on('console-message', (event) => {
    if (event.level === 'error') console.error(event.message);
  });
  card.setAlwaysOnTop(true, 'screen-saver');
  cardwin.clickThrough(card, { zoom: () => card.webContents.getZoomFactor() });
  safePage(card);
  card.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') { event.preventDefault(); card.close(); }
  });
  card.on('closed', () => { settings = null; place(); });
  card.loadFile(path.join(__dirname, 'settings.html')).then(() => {
    if (card.isDestroyed()) return;
    placeSettings();
    card.webContents.send('weight-state', { weights: catalog(defaults, state.items, overrides), selected: selection });
    card.show();
    raiseDialogs();
  }).catch(() => { if (!card.isDestroyed()) card.destroy(); });
}

function setShown(on) {
  hidden = !on;
  if (hidden && modal()) settings.close();
  place();
}
function menuItems() {
  return [
    ...(lock?.topItems() ?? []),
    { type: 'title', label: '무게추' },
    { id: 'refresh', type: 'item', label: '다시 조회', disabled: pending, tip: 'AI 커넥터에서 세 보관처와 가방 무게를 읽습니다.' },
    { id: 'settings', type: 'item', label: '아이템 무게 설정', tip: '기본값을 확인하거나 개당 무게를 보정합니다.' },
    { type: 'sep' },
    { id: 'scale', type: 'stepper', label: '배율', value: cfg.scale, unit: '%', ...SCALE, tip: '위젯·메뉴·설정 창 전체 크기' },
    { id: 'text', type: 'stepper', label: '글자', value: cfg.text, unit: '%', ...TEXT, tip: '트리맵과 보관처의 글자 크기' },
    { id: 'lock-toggle', type: 'toggle', label: '자동 잠금', on: cfg.lock === true,
      tip: '오버레이 밖에서 3초 뒤 잠깁니다. 오버레이 위에서 마우스를 흔들면 풉니다.' },
    ...(toast?.menuItems() ?? []),
    { type: 'line', label: '업데이트', value: '개발 버전입니다', disabled: true, tip: '로컬 개발판' },
    { id: 'visibility', type: 'item', label: hidden ? '보이기' : '숨기기' },
    { type: 'sep' },
    { type: 'bar', buttons: [
      { id: 'notice', icon: 'info', label: '이용 안내 보기' },
      { id: 'applog', icon: 'log', label: '앱 로그 보기' },
      ...(toast?.barButtons() ?? []),
    ], end: { id: 'quit', icon: 'power', text: '종료', label: '종료' } },
  ];
}
function menuAct(id, option) {
  if (id === 'scale' || id === 'text') {
    saveCfg({ [id]: stepped(option, id === 'scale' ? SCALE : TEXT, cfg[id]) });
    if (id === 'scale') { place(); placeSettings(); }
    else publishState();
    return true;
  }
  if (id.startsWith('toast-')) return toast?.menuAct(id, option);
  if (id === 'lock-toggle') { lock?.toggle(); return true; }
  if (id === 'lock-release') return lock?.menuAct(id);
  if (id === 'notice') setImmediate(() => void askNotice('view'));
  if (id === 'applog') setImmediate(() => openLog());
  if (id === 'refresh') void refresh(true);
  if (id === 'settings') setImmediate(() => { setShown(true); openSettings(); });
  if (id === 'visibility') setShown(hidden);
  if (id === 'quit') app.quit();
}
function openMenu() {
  if (modal()) return;
  tip?.show(null);
  const p = screen.getCursorScreenPoint();
  menu ??= ctxmenu.create();
  menu.open({ build: menuItems, act: menuAct, zoom: scale(), onClose: () => setTimeout(place, 100),
    anchor: { x: p.x, y: p.y + 5, right: true, beside: win.getBounds() } });
}

function trayIcon() {
  const pixels = Buffer.alloc(16 * 16 * 4);
  for (let y = 2; y < 15; y++) {
    const inset = y < 6 ? 5 : y < 8 ? 4 : 2;
    for (let x = inset; x < 16 - inset; x++) {
      if (y < 5 && x > 5 && x < 10) continue;
      pixels.set([106, 193, 114, 255], (y * 16 + x) * 4);
    }
  }
  return nativeImage.createFromBitmap(pixels, { width: 16, height: 16 });
}

function createWindow() {
  win = new BrowserWindow({ width: WIDTH, height: HEIGHT, backgroundColor: '#00000000', show: false, frame: false,
    transparent: true, hasShadow: false, resizable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true,
    title: '무게추', icon: trayIcon(), webPreferences: prefs() });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true, { forward: true });
  safePage(win);
  if (smoke) win.webContents.on('console-message', (event) => {
    if (event.level === 'error') console.error(event.message);
  });
  lock = lockLib.create({
    win, zoom: () => overlayZoom, ipc: ipcMain, toPage: (data) => message(win, data),
    enabled: () => cfg.lock === true, save: (on) => saveCfg({ lock: on }), appMode: () => !gameRect(),
    blocked: () => !!(menu?.isOpen() || dock?.active() || modal() || logUi?.window()?.isVisible()),
    onState: () => tip?.show(null), opacity: () => 1, side: () => cfg.dock === 'left' ? 'left' : 'right',
  });
  hit = hitpoll.create({ win, zoom: () => overlayZoom, hold: () => dock?.active(), get: () => interactive,
    sample: (point) => lock.sample(point), locked: () => lock.locked(),
    set: (on) => {
      interactive = on;
      win.setIgnoreMouseEvents(!on, { forward: true });
      if (!on && !smoke) tip?.show(null);
    } });
  dock = dockLib.create({ win, name: 'weight-widget-dev', title: '무게추', gameRect, appMode: () => !gameRect(),
    dock: () => cfg.dock, valign: () => cfg.valign, cursor: () => screen.getCursorScreenPoint(), keys,
    onState: ({ on }) => {
      if (on) interactive = true;
      else hit.tick();
    }, onDrop: ({ dropped, ...position }) => {
      try { saveCfg(position); } catch { cfg = { ...cfg, ...position }; }
      place();
    }, onCancel: place });
  win.on('closed', () => app.quit());
  return win.loadFile(path.join(__dirname, 'index.html')).then(() => {
    overlayReady = true;
    publishState();
    place();
  });
}

ipcMain.on('weight-ui', (event, action, value) => {
  if (action === 'tip-size') { tip?.measure(event.sender, value); return; }
  if (modal() && event.sender === settings.webContents) {
    if (action === 'close') settings.close();
    return;
  }
  if (!win || event.sender !== win.webContents) return;
  if (action === 'hits') hit.setRects(value);
  if (action === 'menu') openMenu();
  if (action === 'tip' && !menu?.isOpen() && !modal() && !lock?.locked()) tip?.show(value);
  if (action === 'drag') { tip?.show(null); dock.start(); }
  if (action === 'drop') dock.end();
  if (action === 'select' && (value === null || typeof value === 'string')) selection = value;
});

ipcMain.handle('weight-edit', (event, key, value) => {
  if (!modal() || event.sender !== settings.webContents ||
      (value !== null && !validWeight(value)) ||
      !catalog(defaults, state.items, overrides).some((item) => item.key === key)) return { ok: false };
  const next = Object.assign(Object.create(null), overrides);
  if (value === null) delete next[key];
  else next[key] = value;
  try { save('weight-overrides.json', { version: 1, items: next }); }
  catch { return { ok: false }; }
  overrides = next;
  const note = value === null ? '기본 무게로 복원했습니다' : '개당 무게를 저장했습니다';
  const entry = logLine('info', note);
  toast?.notify({ text: note, level: 'info', log: entry?.id });
  publishState();
  return { ok: true };
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) setShown(true); });
  app.on('window-all-closed', () => {});
  app.whenReady().then(async () => {
    cfg = load('overlay.json', {});
    cfg = { ...cfg, scale: stepped(cfg.scale, SCALE), text: stepped(cfg.text, TEXT) };
    const noticeVersion = consent.noticeVersion(__dirname);
    if ((cfg.notice || 0) < noticeVersion) {
      const accepted = await askNotice('ask');
      if (accepted !== true) { app.quit(); return; }
      saveCfg({ notice: noticeVersion, noticeAt: new Date().toISOString() });
    }
    overrides = cleanOverrides(load('weight-overrides.json', {}).items);
    applog = applogLib.create({ dir: file('logs'), app: 'weight-widget', version: app.getVersion(), dev: true });
    logLine('info', '시작했습니다');
    await createWindow();
    tip = tipLib.create({ overlay: win, zoom: () => overlayZoom, text: () => cfg.text / 100, prefs: prefs(),
      under: () => { if (toast?.window()?.isVisible()) toast.window().moveTop(); raiseDialogs(); } });
    toast = toastLib.create({ title: '무게추 알림', source: '무게추', gameRect,
      gameVisible: () => !!gameRect(), zoom: scale, always: !!smoke,
      under: raiseDialogs, onLog: openLog, settings: () => cfg.toast,
      save: (patch) => saveCfg({ toast: { ...cfg.toast, ...patch } }),
    });
    layerTimer = setInterval(raise, 2000);
    if (smoke) {
      await require('../test/smoke').run({ win, settings: () => settings, menu: () => menu?.window(), smoke,
        tip: tip.window, toast: toast.window, raise, lock,
        setGame: (next) => { game = next; place(); },
        chooseFixture: (snapshot) => { state = snapshot; publishState(); } });
      app.quit();
      return;
    }
    tray = new Tray(trayIcon());
    tray.setToolTip('무게추 · 개발 버전');
    tray.on('click', () => setShown(!win.isVisible()));
    tray.on('right-click', () => tray.popUpContextMenu(ctxmenu.toNative(menuItems(), menuAct)));
    startTracker();
    await refresh();
  }).catch((error) => { console.error(error.stack); app.exit(1); });
}
app.on('before-quit', () => { clearInterval(layerTimer); hit?.stop(); tracker?.kill(); applog?.close(); });
