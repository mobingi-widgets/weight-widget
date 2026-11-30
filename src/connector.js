'use strict';

const { execFile } = require('node:child_process');
const path = require('node:path');
const { promisify } = require('node:util');
const { readItems } = require('./model');
const exec = promisify(execFile);
const workspace = path.resolve(__dirname, '../..');

async function query(command) {
  let output;
  try {
    ({ stdout: output } = await exec('python', [path.join(workspace, 'tools', 'mm.py'), command, '--pretty'], {
      cwd: workspace, windowsHide: true, timeout: 15000, maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    }));
  } catch (error) {
    if (error.code !== 5) throw new Error(error.code === 'ENOENT' ? 'Python 실행 파일을 찾을 수 없습니다.' : 'AI 커넥터 조회에 실패했습니다. 다시 연결해 주세요.');
    try {
      const reason = JSON.parse(error.stdout).reason;
      if (reason === 'game_off') throw new Error('마비노기 모바일을 실행한 뒤 다시 연결해 주세요.');
    } catch (failure) {
      if (!(failure instanceof SyntaxError)) throw failure;
    }
    throw new Error('게임 설정에서 ‘MM AI 에이전트 활성화’를 켠 뒤 다시 연결해 주세요.');
  }
  const body = JSON.parse(output);
  if (!body || body.error || body.status === 'rejected') throw new Error('게임에서 조회 요청을 처리하지 못했습니다.');
  return body;
}

async function snapshot() {
  const response = await query('get_items');
  const items = readItems(response.items ?? response);
  const bag = await query('get_inventory');
  const weightValue = (values) => values.find((value) => Number.isFinite(value) && value >= 0 && value < 1e9);
  const current = weightValue([bag.CurrentInventoryWeight, bag.CurrentInventoryWeightAsDecimal]);
  const max = weightValue([bag.MaxInventoryWeight, bag.MaxInventoryWeightAsDecimal]);
  const inventory = current !== undefined && max > 0
    ? { current, max } : null;
  return { items, inventory };
}

module.exports = { snapshot };
