'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const installed = [
  process.env.WEIGHT_WIDGET_ELECTRON,
  path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'),
].find((candidate) => candidate && fs.existsSync(candidate));
if (!installed) throw new Error('Electron is required (WEIGHT_WIDGET_ELECTRON or local dependencies).');

// devmark (marks any window a dev run opens): MOBINGI_DEVMARK = the path of the script (MOBINGI_DEVMARK_TEXT its label),
// else the workspace's tools/dev/devmark.js next to this app. A value that is not a file stops here, once.
const marker = (() => {
  const given = process.env.MOBINGI_DEVMARK;
  if (given) {
    if (!fs.existsSync(given)) throw new Error(`MOBINGI_DEVMARK는 devmark.js의 경로여야 합니다 (없는 파일: ${given}) - 안내 글은 MOBINGI_DEVMARK_TEXT`);
    return given;
  }
  const sibling = path.join(root, '..', 'tools', 'dev', 'devmark.js');
  return fs.existsSync(sibling) ? sibling : null;
})();

const output = path.resolve(root, 'artifacts', 'overlay-style');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'weight-widget-page-'));
function run(folder, accept) {
  fs.mkdirSync(folder);
  if (accept === 'yes') {
    const key = JSON.stringify(['Quest', '<color=#FFC448>특제 얼음 딸기주스</color>']);
    fs.writeFileSync(path.join(folder, 'weight-overrides.json'), JSON.stringify({ version: 1, items: { [key]: 0.25 } }));
  }
  const smoke = path.join(folder, 'result.json');
  const env = { ...process.env, WEIGHT_WIDGET_SMOKE: smoke, NOTICE_AUTO: accept };
  delete env.NOTICE_SHOT;
  delete env.ELECTRON_RUN_AS_NODE;
  if (accept === 'yes') env.WEIGHT_WIDGET_CAPTURE = output;
  if (marker) {
    env.NODE_OPTIONS = '--require "' + marker.replace(/\\/g, '/') + '"';
    env.DEV_MARK = process.env.MOBINGI_DEVMARK_TEXT || 'Weight Widget / offscreen';
  }
  const result = spawnSync(installed, [root], { cwd: root, env, windowsHide: true, encoding: 'utf8', timeout: 45000 });
  if (result.error || result.status !== 0 || result.stderr?.includes('offscreen: a window reached the screen')) {
    throw result.error || new Error(result.stderr || `Electron exited with ${result.status}`);
  }
  return smoke;
}

try {
  const declined = run(path.join(temp, 'declined'), 'no');
  assert.equal(fs.existsSync(declined), false);
  assert.equal(fs.existsSync(path.join(path.dirname(declined), 'overlay.json')), false);
  fs.mkdirSync(output, { recursive: true });
  // the notice card as it is drawn (NOTICE_SHOT: a picture, then "no")
  const shot = path.join(temp, 'shot');
  fs.mkdirSync(shot);
  const shotEnv = { ...process.env, WEIGHT_WIDGET_SMOKE: path.join(shot, 'result.json'), NOTICE_SHOT: path.join(output, 'notice.png') };
  delete shotEnv.ELECTRON_RUN_AS_NODE;
  delete shotEnv.NOTICE_AUTO;
  const shotRun = spawnSync(installed, [root], { cwd: root, windowsHide: true, encoding: 'utf8', timeout: 45000, env: shotEnv });
  assert.equal(shotRun.status, 0, shotRun.stderr);
  assert.ok(fs.existsSync(path.join(output, 'notice.png')), 'notice picture');
  const report = run(path.join(temp, 'accepted'), 'yes');
  assert.equal(JSON.parse(fs.readFileSync(report, 'utf8')).ok, true);
  console.log('Offscreen page checks passed. Captures:', output);
} finally {
  fs.rmSync(temp, { force: true, recursive: true });
}
