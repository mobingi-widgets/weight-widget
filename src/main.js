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
const updater = require('./shared/updater');
const trayState = require('./shared/tray-state');
const nogameLib = require('./shared/nogame');
const autoreadLib = require('./autoread');
const placeLib = require('./shared/place');
const autostartLib = require('./shared/autostart');
const { catalog, indexDefaults, cleanOverrides, validWeight } = require('./model');
const agentCommands = require('./agent-commands');
const { snapshot } = require('./connector');
const cli = require('./shared/findcli');
const defaults = indexDefaults(require('./weights.json').items);

const NAME = '무게추';
const ROOT = path.join(__dirname, '..');
const ASSETS = path.join(ROOT, 'assets');
// a developer's copy (a git checkout or worktree - a .git here): no updates, nothing written to the update state it
// would share with the installed copy - ☰ says "개발 버전입니다"
const DEV = fs.existsSync(path.join(ROOT, '.git'));
app.setName('weight-widget');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
if (smoke) app.setPath('userData', path.dirname(smoke));

const WIDTH = 388;
const HEIGHT = 346;
// 잠금 때 작게 (☰, user 2026-11-30): locked, one line this size, on the same edge it is docked to
const MINI = { width: 290, height: 30 };
const miniNow = () => cfg.lockSmall === true && !!lock?.shrunk() && !!gameRect();
let miniSent = null;
const SCALE = { min: 70, max: 150, step: 10 };
const TEXT = { min: 80, max: 150, step: 10 };
const stepped = (value, range, fallback = 100) => {
  const n = Number(value);
  return Number.isFinite(n) && n >= range.min && n <= range.max && n % range.step === 0 ? n : fallback;
};
let win, settings, tray, tracker, hit, dock, menu, tip, toast, applog, logUi, lock;
let uui = null;            // updates (update-ui.js)
let noGame = null;         // 게임 없을 때 (nogame.js)
let autostart = null;      // 부팅 시 자동 실행 (autostart.js - the installed copy only)
let trayUi = null;         // the tray icon's state (tray-state.js)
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
let lockState = 'open';
let readLog = null;        // the last "보관처를 조회했습니다" log line (the manual read's toast links it)
// 자동 조회 (☰, user 2026-12-01) - the timing in autoread.js, the read here (refresh)
const reads = autoreadLib.create({ read: (kind) => refresh(kind), seconds: () => cfg.autoRead,
  game: () => !!game.found, paused: () => hidden });

// the 2 s raise, only where the order is wrong (user 2026-12-01: the flicker - shared/zorder.js; gamewin.ps1 "zorder")
const zorder = require('./shared/zorder').create({
  ask: (id, hwnds) => { if (!tracker?.stdin?.writable) return false; tracker.stdin.write(`zorder ${id} ${hwnds.join(',')}\n`); return true; },
});
const keys = createDragKeys({ send: (on) => {
  if (tracker?.stdin.writable) tracker.stdin.write(on ? 'keys on\n' : 'keys off\n');
} });
const modal = () => settings && !settings.isDestroyed();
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

// From the GitHub releases of mobingi-widgets/weight-widget: update-ui.js (the window, the steps) on updater.js (signed,
// strictly newer only), as the other overlays. Never installs or restarts by itself; a source run only reports.
function makeUpdateUi() {
  return require('./shared/update-ui').create({
    dir: ASSETS, repo: 'weight-widget', app: 'weight-widget', version: app.getVersion(), title: NAME,
    userData: app.getPath('userData'), dev: () => DEV,
    canInstall: () => app.isPackaged && !DEV,
    stageRoot: () => path.join(process.resourcesPath, '.update'),
    previousDir: () => path.join(process.resourcesPath, '.update', 'previous'),
    installOpts: () => ({ appDir: path.join(process.resourcesPath, 'app'), keep: [], launch: process.execPath, launchCwd: path.dirname(process.execPath),
      launchArgs: autoHidden() ? autostartLib.FLAG : '' }),
    cfg: () => cfg, saveCfg, near: gameRect,
    page: (m) => { if (m.type === 'update-toast') toast?.notify({ text: m.text, level: m.level || 'info' }); else message(win, m); },
    quit: () => app.quit(),
    zoom: scale,
  });
}
const markHealthy = () => { if (!DEV) updater.markHealthy(path.join(app.getPath('userData'), 'update-ok.json'), app.getVersion()); };

// 게임 없을 때 [숨김 | 창] (nogame.js): with no game the overlay already sits in the work area as a window - 숨김 hides it
const autoHidden = () => !!noGame?.hidden();
function updateTray() {
  trayUi?.update({ hidden: hidden || autoHidden(), why: !hidden && autoHidden() ? '게임 없음' : '', problem: state.phase === 'error' ? 'AI 커넥터' : '' });
}
function trayClick() {
  if (hidden) setShown(true);
  else if (autoHidden()) { noGame.reveal(); place(); updateTray(); }
  else setShown(false);
}

function logLine(level, messageText, detail) {
  try { return applog?.log(level, '무게추', messageText, detail); } catch { return null; }
}

function openLog(id) {
  logUi ??= applogUiLib.create({ log: applog, title: '무게추', zoom: scale, near: gameRect });
  logUi.open(id);
}

function askNotice(mode) {
  return consent.ask({ dir: __dirname, iconDir: ASSETS, title: '무게추 — 이용 안내', mode, zoom: scale(), onShown: markHealthy,
    near: gameRect, seen: cfg.notice || 0 });
}

function raiseDialogs() {
  if (modal() && settings.isVisible()) settings.moveTop();
  consent.keepTop();
  logUi?.keepTop();
  cliCard?.keepTop();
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
  if (hidden || autoHidden() || (game.found && game.minimized && !modal() && !menu?.isOpen())) {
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
  const mini = miniNow();
  if (mini !== miniSent) { miniSent = mini; message(win, { type: 'mini', on: mini }); }
  const width = Math.round((mini ? MINI.width : WIDTH) * zoom);
  const height = Math.round((mini ? MINI.height : HEIGHT) * zoom);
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
  message(win, { ...state, weights: rows, text: cfg.text, tileShow: { count: cfg.tileCount !== false, weight: cfg.tileWeight !== false } });
  message(settings, { weights: rows, selected: selection });
}

// what the overlay's tooltip says for a failed read (connector.js statuses)
function connectorText(error) {
  switch (error.status) {
    case 'off': return error.reason === 'game_off' ? '게임이 꺼져 있습니다.' : '게임 설정의 ‘MM AI 에이전트 활성화’가 꺼져 있습니다.';
    case 'noexe': return 'AI 커넥터를 찾지 못했습니다 · ☰ → 커넥터 위치 지정…';
    case 'blocked': return '게임에 AI 에이전트 확인 창이 떠 있습니다.';
    case 'timeout': return 'AI 커넥터 응답이 없습니다.';
    default: return 'AI 커넥터 응답이 없습니다.';
  }
}

// one read (autoread.js decides when): kind 'start' | 'auto' | 'unlock' | 'manual' | 'recover' -> 'ok' | 'off' | 'error'.
// The ones the user did not ask for stay quiet: no "조회 중" over the numbers, no repaint (or tooltip closed) when
// nothing changed, and a log line only when the outcome changes - not one every few seconds.
async function refresh(kind) {
  const loud = kind === 'manual' || kind === 'start';
  const before = state;
  if (!before.updatedAt) { state = { ...state, phase: 'loading', error: null }; publishState(); }
  let result;
  try {
    const next = await snapshot();
    state = { ...next, phase: 'ready', updatedAt: Date.now() };
    if (loud || before.phase !== 'ready') readLog = logLine('info', '보관처를 조회했습니다');
    result = 'ok';
  } catch (error) {
    // the connector off (exit 5) is quiet: a dim mark, why in its tooltip, one info line in the log - no "!"
    const off = error.status === 'off';
    state = { ...state, phase: off ? 'off' : 'error', error: connectorText(error), noexe: error.status === 'noexe' };
    if (loud || before.phase !== state.phase || before.error !== state.error) {
      logLine(off ? 'info' : 'warn', '보관처를 조회하지 못했습니다', `${error.status || 'bad'} · ${error.message}`);
    }
    result = off ? 'off' : 'error';
  }
  const same = before.phase === state.phase && before.error === state.error && before.updatedAt &&
    JSON.stringify([before.items, before.inventory]) === JSON.stringify([state.items, state.inventory]);
  if (!same) { publishState(); updateTray(); }
  return result;
}

// ☰ → 커넥터 위치 지정… (user 12-06): where MabinogiMobile_CLI.exe is - the 커넥터 위치 card (shared/clicard.js, user
// 12-07: state line · path box · 🔍 찾기 · 자동 감지); a pick is kept in the settings (cfg.cliPath) and tried right after
// MOBINGI_CLI (shared/findcli.js); 자동 감지 that finds it drops the pick (null). Inside mobingi-addon the host's card.
let cliCard = null;
const connectorCard = () => (cliCard ??= require('./shared/clicard').create({ get: () => cfg.cliPath || null,
  set: (file) => { saveCfg({ cliPath: file || null }); cli.setChosen(() => cfg.cliPath || null); },
  near: gameRect, zoom: scale, title: '무게추', log: (level, text) => logLine(level, '커넥터 위치', text) }));
let picking = false;
async function pickCli() {
  if (picking) return;
  picking = true;
  try {
    tip?.show(null);
    // inside mobingi-addon the host's one path and its card; the app's own cliPath unused
    const host = cli.hostCli();
    const r = host ? await host.pick() : await connectorCard().open();
    if (!r || r.picked === false || r.changed === false) return;
    logLine('info', '커넥터 위치 지정', r.path || '자동 감지');
    const read = await reads.request('manual');          // (within the 5 s cool-down: as soon as it allows)
    if (read.ago !== undefined) setTimeout(() => void reads.request('manual'), autoreadLib.COOL_MS - read.ago + 50);
  } catch (error) {
    logLine('warn', '커넥터 위치 지정 실패', String(error?.message || error));
  } finally {
    picking = false;
  }
}

// ☰ 다시 조회: within the 5 s cool-down only "N초 전 조회했습니다"
async function readNow() {
  const r = await reads.request('manual');
  if (r.ago !== undefined) toast?.notify({ text: `${Math.max(1, Math.round(r.ago / 1000))}초 전 조회했습니다`, level: 'info' });
  else if (r.status === 'ok') toast?.notify({ text: '보관처를 조회했습니다', level: 'info', log: readLog?.id });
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
    if (next.type === 'zorder') { zorder.reply(next); return; }     // (the windows' real order: shared/zorder.js)
    if (next.found && !game.found) cli.forget();      // the game just came: a 'not found' is looked at again now
    game = next;
    noGame?.tick(!!game.found);
    place();
  });
  tracker.on('exit', () => { game = { found: false }; place(); });
}

// 아이템 무게 설정: the middle of the game window, or of the primary monitor without one / with it minimized
// (shared/place.js - user 2026-12-01, every program alike)
function settingsPlacement() {
  const anchor = gameRect();
  const area = placeLib.areaOf(anchor);
  const { l, r, t, b } = cardwin.MARGIN;
  const zoom = Math.min(scale(), area.width / (590 + l + r), area.height / (430 + t + b));
  return { zoom, bounds: cardwin.toWindow(placeLib.center(590 * zoom, 430 * zoom, anchor), zoom) };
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

// the AI agent channel (user 2026-12-02, docs/agent-channel-design.md): always on - 127.0.0.1 standalone, or registered
// in the mobingi-addon host (shared/agent.js decides). Commands: agent-commands.js (reads of the last snapshot, refresh
// through autoread.js's cool-down, the auto-read interval).
let channel = null;
function startAgent() {
  const agentLib = require('./shared/agent');
  channel = agentLib.create({ app: 'weight-widget', name: NAME, version: app.getVersion(), dev: DEV, dir: path.join(app.getPath('appData'), 'mobingi-agent'),
    log: (level, src, msg, detail) => { try { return applog?.log(level, src, msg, detail); } catch { return null; } },
    applog, consent: () => (cfg.notice || 0) >= consent.noticeVersion(__dirname),
    show: () => setShown(true), hide: () => setShown(false), updates: uui,
    commands: agentCommands.create({ fail: agentLib.fail,
      state: () => state,
      weights: () => new Map(catalog(defaults, state.items, overrides).map((row) => [row.key, row.weight])),
      read: () => reads.request('manual'),
      intervals: autoreadLib.INTERVALS, autoRead: () => autoreadLib.interval(cfg.autoRead),
      setAutoRead: (seconds) => saveCfg({ autoRead: seconds }) }) });
  channel.start();
}

function setShown(on) {
  hidden = !on;
  if (hidden && modal()) settings.close();
  if (on) noGame?.reveal();
  place();
  updateTray();
}
function menuItems() {
  return [
    ...(state.phase === 'error' && state.noexe ? [{ id: 'cli-pick', type: 'item', label: '⚠ AI 커넥터를 찾지 못했습니다', tip: '눌러서 커넥터 위치 지정', warn: true }] : []),
    ...(lock?.topItems() ?? []),
    { type: 'title', label: '무게추' },
    { id: 'refresh', type: 'item', label: '다시 조회', disabled: reads.busy(), tip: 'AI 커넥터에서 세 보관처와 가방 무게를 읽습니다.' },
    { id: 'autoread', type: 'segment', label: '자동 조회', tip: '보관처를 다시 읽는 간격 — 게임이나 AI 커넥터가 꺼져 있으면 쉼',
      options: autoreadLib.INTERVALS.map((n) => ({ id: String(n), label: n + '초', on: autoreadLib.interval(cfg.autoRead) === n })) },
    { id: 'settings', type: 'item', label: '아이템 무게 설정', tip: '기본값을 확인하거나 개당 무게를 보정합니다.' },
    { id: 'cli-pick', type: 'item', label: '커넥터 위치 지정…', tip: cli.shownPath(cfg.cliPath) ? `지정: ${cli.shownPath(cfg.cliPath)}` : '' },
    { type: 'sep' },
    { id: 'scale', type: 'stepper', label: '배율', value: cfg.scale, unit: '%', ...SCALE, tip: '위젯·메뉴·설정 창 전체 크기' },
    { id: 'text', type: 'stepper', label: '글자', value: cfg.text, unit: '%', ...TEXT, tip: '트리맵과 보관처의 글자 크기' },
    { id: 'lock-toggle', type: 'toggle', label: '자동 잠금', on: cfg.lock === true,
      tip: '오버레이 밖에서 3초 뒤 잠깁니다. 오버레이 위에서 마우스를 흔들면 풉니다.' },
    { id: 'tileshow', type: 'segment', label: '칸 표시', tip: '트리맵 칸의 이름 아래 — 수량 · 무게, 각각 켜고 끔',
      options: [['count', '수량', cfg.tileCount !== false], ['weight', '무게', cfg.tileWeight !== false]].map(([id, label, on]) => ({ id, label, on })) },
    { id: 'opacity', type: 'segment', label: '투명도',
      options: [1, 0.9, 0.8, 0.7, 0.6].map((o) => ({ id: String(o), label: String(Math.round(o * 100)), on: Math.abs((cfg.opacity || 1) - o) < 0.01 })) },
    { id: 'lock-small', type: 'toggle', label: '잠금 때 작게', on: cfg.lockSmall === true,
      tip: '잠긴 동안 한 줄로 — 가방 % · 내 창고 · 계정창고 무게' },
    ...(toast?.menuItems() ?? []),
    { id: 'nogame', type: 'segment', label: '게임 없을 때', tip: '게임 창을 찾지 못할 때 — 숨김: 트레이 아이콘만 · 창: 그대로 표시',
      options: [['hide', '숨김'], ['window', '창']].map(([id, label]) => ({ id, label, on: cfg.noGame === id })) },
    { id: 'visibility', type: 'item', label: hidden ? '보이기' : '숨기기' },
    { type: 'sep' },
    ...(uui?.menuItems() ?? []),
    { type: 'sep' },
    { type: 'bar', buttons: [
      { id: 'notice', icon: 'info', label: '이용 안내 보기' },
      ...(autostart ? [autostart.button()] : []),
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
  if (id.startsWith('upd-')) return uui ? uui.menuAct(id) : false;
  if (id.startsWith('toast-')) return toast?.menuAct(id, option);
  if (id === 'nogame') {
    if (option === 'hide' || option === 'window') { saveCfg({ noGame: option }); noGame?.setting(option); place(); updateTray(); }
    return true;
  }
  if (id === 'autostart') return autostart ? autostart.set(option === 'on') : false;
  if (id === 'lock-toggle') { lock?.toggle(); return true; }
  if (id === 'tileshow') {
    if (option === 'count') saveCfg({ tileCount: cfg.tileCount === false });
    if (option === 'weight') saveCfg({ tileWeight: cfg.tileWeight === false });
    publishState();
    return true;
  }
  if (id === 'opacity') {
    const o = Number(option);
    if ([1, 0.9, 0.8, 0.7, 0.6].includes(o)) { saveCfg({ opacity: o }); win?.setOpacity(o); }
    return true;
  }
  if (id === 'autoread') {
    if (autoreadLib.INTERVALS.includes(Number(option))) saveCfg({ autoRead: Number(option) });
    return true;
  }
  if (id === 'lock-small') { saveCfg({ lockSmall: cfg.lockSmall !== true }); place(); return true; }
  if (id === 'lock-release') return lock?.menuAct(id);
  if (id === 'notice') setImmediate(() => void askNotice('view'));
  if (id === 'applog') setImmediate(() => openLog());
  if (id === 'refresh') void readNow();
  if (id === 'cli-pick') setImmediate(() => void pickCli());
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

function createWindow() {
  win = new BrowserWindow({ width: WIDTH, height: HEIGHT, backgroundColor: '#00000000', show: false, frame: false,
    transparent: true, hasShadow: false, resizable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true,
    title: NAME, icon: path.join(ASSETS, 'icon.png'), webPreferences: prefs() });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true);
  win.setOpacity(cfg.opacity || 1);
  safePage(win);
  if (smoke) win.webContents.on('console-message', (event) => {
    if (event.level === 'error') console.error(event.message);
  });
  lock = lockLib.create({
    win, zoom: () => overlayZoom, ipc: ipcMain, toPage: (data) => message(win, data),
    enabled: () => cfg.lock === true, save: (on) => saveCfg({ lock: on }), appMode: () => !gameRect(),
    blocked: () => !!(menu?.isOpen() || dock?.active() || modal() || logUi?.window()?.isVisible()),
    onState: (now) => {
      tip?.show(null);
      place();
      if (lockState !== 'open' && now === 'open') void reads.request('unlock');     // 잠금 해제 = one read (cool-down applies)
      lockState = now;
    }, opacity: () => cfg.opacity || 1, side: () => cfg.dock === 'left' ? 'left' : 'right',
  });
  hit = hitpoll.create({ win, zoom: () => overlayZoom, hold: () => dock?.active(), get: () => interactive,
    sample: (point) => lock.sample(point), locked: () => lock.locked(),
    set: (on) => {
      interactive = on;
      win.setIgnoreMouseEvents(!on);
      if (!on && !smoke) tip?.show(null);
    } });
  dock = dockLib.create({ win, name: smoke ? 'weight-widget-test' : 'weight-widget', title: NAME, gameRect, appMode: () => !gameRect(),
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
    uui?.pageState();
    markHealthy();           // an update waits for this, else it rolls back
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
  app.on('second-instance', (_event, argv) => { if (win && !autostartLib.quiet(argv)) setShown(true); });
  app.on('window-all-closed', () => {});
  app.whenReady().then(async () => {
    cfg = load('overlay.json', {});
    cfg = { ...cfg, scale: stepped(cfg.scale, SCALE), text: stepped(cfg.text, TEXT), opacity: [0.9, 0.8, 0.7, 0.6].includes(cfg.opacity) ? cfg.opacity : 1,
      noGame: cfg.noGame === 'window' ? 'window' : 'hide', autostart: cfg.autostart === true, lockSmall: cfg.lockSmall === true,
      autoRead: autoreadLib.interval(cfg.autoRead), cliPath: typeof cfg.cliPath === 'string' && cfg.cliPath ? cfg.cliPath : null };
    cli.setChosen(() => cfg.cliPath || null);
    uui = makeUpdateUi();
    if (process.env.UPDATE_DEMO) { await uui.demo(process.env.UPDATE_DEMO); app.quit(); return; }
    if (process.env.MOBINGI_UPDATE_SELFTEST) { await uui.selfTest(process.env.MOBINGI_UPDATE_SELFTEST); return; }
    const noticeVersion = consent.noticeVersion(__dirname);
    if ((cfg.notice || 0) < noticeVersion) {
      // first run, or a newer notice: ask before anything starts; with the old version kept aside (an update), offer
      // going back instead of quitting
      const accepted = await askNotice(app.isPackaged && !DEV && uui.hasPrevious() ? 'guard' : 'ask');
      if (accepted === 'rollback') { uui.rollback(); return; }
      if (accepted !== true) { app.quit(); return; }
      saveCfg({ notice: noticeVersion, noticeAt: new Date().toISOString() });
    }
    overrides = cleanOverrides(load('weight-overrides.json', {}).items);
    applog = applogLib.create({ dir: file('logs'), app: 'weight-widget', version: app.getVersion(), dev: DEV });
    logLine('info', `시작 · ${app.getVersion()}`);
    autostart = autostartLib.create({
      name: 'mobingi-weight-widget', installed: () => app.isPackaged, exe: () => process.execPath,
      want: () => cfg.autostart === true, save: (on) => saveCfg({ autostart: on }),
      onFail: (_kind, text) => toast?.notify({ text, level: 'warn' }),
      login: { get: (o) => app.getLoginItemSettings(o), set: (o) => app.setLoginItemSettings(o) },
    });
    if (!smoke) autostart.sync();
    noGame = nogameLib.create({
      setting: () => cfg.noGame, quiet: !smoke && autostartLib.quiet(process.argv), setMode: () => {},
      onHide: () => { if (modal()) settings.close(); place(); updateTray(); },
      onShow: () => { place(); updateTray(); },
    });
    await createWindow();
    tip = tipLib.create({ overlay: win, zoom: () => overlayZoom, text: () => cfg.text / 100, prefs: prefs(),
      under: () => { if (toast?.window()?.isVisible()) toast.window().moveTop(); raiseDialogs(); } });
    toast = toastLib.create({ title: '무게추 알림', source: '무게추', gameRect,
      gameVisible: () => !!gameRect(), zoom: scale, always: !!smoke,
      under: raiseDialogs, onLog: openLog, settings: () => cfg.toast,
      save: (patch) => saveCfg({ toast: { ...cfg.toast, ...patch } }),
    });
    layerTimer = setInterval(() => zorder.arrange(raise), 2000);   // (only what is out of place moves - no flicker)
    if (smoke) {
      await require('../test/smoke').run({ win, settings: () => settings, menu: () => menu?.window(), smoke,
        tip: tip.window, toast: toast.window, raise, lock,
        setGame: (next) => { game = next; place(); },
        chooseFixture: (snapshot) => { state = snapshot; publishState(); },
        setCliPath: (p) => { cfg = { ...cfg, cliPath: p }; } });
      app.quit();
      return;
    }
    tray = new Tray(nativeImage.createFromPath(path.join(ASSETS, 'tray.png')));
    trayUi = trayState.create({ tray, dir: ASSETS, name: NAME });
    updateTray();
    tray.on('click', trayClick);
    tray.on('right-click', () => tray.popUpContextMenu(ctxmenu.toNative(menuItems(), menuAct)));
    startTracker();
    startAgent();
    setInterval(() => { noGame.tick(!!game.found); void reads.tick(); }, 1000);
    uui.start();
    setTimeout(() => uui.afterStart(), 4000);      // "x.y.z로 업데이트됨" / "되돌렸습니다" once the toasts are up
    if (app.isPackaged) setTimeout(() => updater.cleanup(path.join(process.resourcesPath, '.update'), app.getVersion()), 90 * 1000);
    await reads.request('start');
  }).catch((error) => { console.error(error.stack); app.exit(1); });
}
app.on('before-quit', () => { channel?.stop(); clearInterval(layerTimer); hit?.stop(); tracker?.kill(); applog?.close(); });
