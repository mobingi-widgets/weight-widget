// connector.js - the game's AI connector (MabinogiMobile_CLI.exe), called straight from Node (no Python, nothing of the
// workspace): the items in the three storages (get_items) and the bag's weight (get_inventory).
// - Reads only: ALLOWED holds the two free reads this app sends - anything else, above all the paid execute_*, is
//   refused here, before a process starts.
// - The exe: shared/findcli.js (MOBINGI_CLI, the registry's install folder, a running game's folder, Program Files (x86) on
//   C: - F:, PATH - the same file in 숙제도우미 and 극악무도한 자동화); a 'noexe' says where it looked.
// - A body (none is sent today): ASCII as it is, anything else as base64:<utf-8> - Windows eats Korean in argv.
// - A failure throws { status }: 'off' (exit 5 - the game's "MM AI 에이전트 활성화" off, or no game: quiet),
//   'noexe', 'blocked' (the game's hourly AI check up), 'timeout', 'bad' (an odd answer), 'refused'.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { readItems } = require('./model');
const cli = require('./shared/findcli');

const ALLOWED = new Set(['get_items', 'get_inventory']);
const LAST_PATH = () => path.join(process.env.LOCALAPPDATA || '', 'MabinogiMobileCLI', 'last-response.json');
const TIMEOUT = 20000;

// eslint-disable-next-line no-control-regex
const encodeBody = (body) => (/^[\x20-\x7e]*$/.test(body) ? body : `base64:${Buffer.from(body, 'utf8').toString('base64')}`);
const fail = (status, text) => Object.assign(new Error(text), { status });

// exit 5's reason, when the CLI printed one (game_off / option_off)
function reasonOf(stdout) {
  try { return JSON.parse(Buffer.from(stdout || '').toString('utf8')).reason || null; } catch { return null; }
}

// one allowed command -> the parsed body (stdout JSON; an empty stdout -> the CLI's last-response.json if it was
// written just now) | throws (above)
async function runCli(command, { body, exe, timeout = TIMEOUT, lastPath = LAST_PATH(), execFileImpl = execFile, locate = cli.locate,
  searched = cli.searched } = {}) {
  if (!ALLOWED.has(command)) throw fail('refused', `보내지 않는 명령: ${command}`);
  const argv = body == null ? [command] : [command, encodeBody(String(body))];
  const file = exe ?? await locate();
  const started = Date.now();
  return new Promise((resolve, reject) => {
    execFileImpl(file, argv, { windowsHide: true, timeout, encoding: 'buffer', maxBuffer: 16 << 20 }, (err, stdout) => {
      if (err) {
        if (err.code === 'ENOENT') reject(fail('noexe', ['MabinogiMobile_CLI.exe를 찾지 못함', searched()].filter(Boolean).join(' · ')));
        else if (err.killed) reject(fail('timeout', '응답 시간 초과'));
        else if (err.code === 5) reject(Object.assign(fail('off', '커넥터 꺼짐 (exit 5)'), { reason: reasonOf(stdout) }));
        else reject(fail('bad', `exit ${err.code}`));
        return;
      }
      const out = Buffer.from(stdout || '').toString('utf8').trim();
      let parsed;
      if (out) {
        try { parsed = JSON.parse(out); } catch { reject(fail('bad', 'JSON이 아닌 응답')); return; }
      } else {
        try {
          if (fs.statSync(lastPath).mtimeMs < started - 1000) throw new Error('old');
          parsed = JSON.parse(fs.readFileSync(lastPath, 'utf8'));
        } catch { reject(fail('bad', '빈 응답')); return; }
      }
      if (parsed && (parsed.status === 'blocked' || parsed.error === 'blocked')) reject(fail('blocked', String(parsed.kind || 'blocked')));
      else if (!parsed || parsed.error || parsed.status === 'rejected') reject(fail('bad', String(parsed?.error || parsed?.status || '응답 없음')));
      else resolve(parsed);
    });
  });
}

const weightValue = (values) => values.find((value) => Number.isFinite(value) && value >= 0 && value < 1e9);

// both reads -> { items, inventory: { current, max } | null }
async function snapshot(run = (command) => runCli(command)) {
  const response = await run('get_items');
  let items;
  try { items = readItems(response.items ?? response); } catch (e) { throw fail('bad', e.message); }
  const bag = await run('get_inventory');
  const current = weightValue([bag.CurrentInventoryWeight, bag.CurrentInventoryWeightAsDecimal]);
  const max = weightValue([bag.MaxInventoryWeight, bag.MaxInventoryWeightAsDecimal]);
  const inventory = current !== undefined && max > 0 ? { current, max } : null;
  return { items, inventory };
}

module.exports = { snapshot, runCli, encodeBody, ALLOWED };
