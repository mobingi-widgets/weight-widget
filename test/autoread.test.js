// src/autoread.js - when 무게추 reads the storages again (자동 조회, user 2026-12-01): the interval, the 5 s cool-down,
// a read in flight, resting while the game or the connector is off. A fake clock and a fake read - no connector.
'use strict';

const t = require('./lib/check')();
const { create, interval, COOL_MS, REST_MS } = require('../src/autoread');

function rig({ seconds = 60, result = 'ok' } = {}) {
  const r = { t: 0, seconds, result, game: true, hidden: false, reads: [], hold: null };
  r.a = create({
    now: () => r.t, seconds: () => r.seconds, game: () => r.game, paused: () => r.hidden,
    read: (kind) => {
      r.reads.push(kind);
      if (r.hold) return new Promise((done) => { r.release = () => done(r.result); });
      return Promise.resolve(r.result);
    },
  });
  r.kinds = () => r.reads.join(',');
  // the clock forward ms, ticking once a second as main.js does
  r.run = async (ms) => { for (let end = r.t + ms; r.t < end;) { r.t += 1000; await r.a.tick(); } };
  return r;
}

(async () => {
  t.check('interval: 5 10 15 30 60, anything else 60', [5, 10, 15, 30, 60].every((n) => interval(n) === n) &&
    interval(undefined) === 60 && interval(7) === 60 && interval('15') === 15);

  let r = rig({ seconds: 10 });
  await r.a.request('start');
  await r.run(9000);
  t.check('no auto read before the interval', r.kinds() === 'start', r.kinds());
  await r.run(1000);
  t.check('an auto read at the interval', r.kinds() === 'start,auto', r.kinds());
  await r.run(30000);
  t.check('then every 10 s', r.kinds() === 'start,auto,auto,auto,auto', r.kinds());

  r = rig({ seconds: 60 });
  await r.a.request('start');
  r.t += 3000;
  let x = await r.a.request('manual');
  t.check('manual within 5 s: not read, how long ago', !x.ran && x.ago === 3000 && r.kinds() === 'start', JSON.stringify(x));
  x = await r.a.request('unlock');
  t.check('unlock within 5 s: not read', !x.ran && r.kinds() === 'start');
  r.t += COOL_MS - 3000;
  x = await r.a.request('unlock');
  t.check('unlock after 5 s: read', x.ran && x.status === 'ok' && r.kinds() === 'start,unlock', JSON.stringify(x));
  r.t += 6000;
  x = await r.a.request('manual');
  t.check('manual after 5 s: read', x.ran && r.kinds() === 'start,unlock,manual');
  await r.run(59000);
  t.check('a manual read restarts the interval', r.kinds() === 'start,unlock,manual', r.kinds());
  await r.run(1000);
  t.check('…and the auto read comes 60 s after it', r.kinds() === 'start,unlock,manual,auto', r.kinds());

  r = rig({ seconds: 5 });
  r.hold = true;
  const first = r.a.request('start');
  r.t += 10000;
  x = await r.a.request('manual');
  t.check('a read in flight: every request dropped', !x.ran && x.busy && r.a.busy(), JSON.stringify(x));
  r.release();
  await first;
  t.check('done: not busy', !r.a.busy());

  r = rig({ seconds: 5, result: 'off' });
  await r.a.request('start');
  t.check('connector off: resting', r.a.resting());
  await r.run(REST_MS - 1000);
  t.check('resting: no auto reads at 5 s', r.kinds() === 'start', r.kinds());
  await r.run(1000);
  t.check('resting with the game there: one quiet try a minute', r.kinds() === 'start,auto', r.kinds());
  r.result = 'ok';
  await r.run(REST_MS);
  t.check('a good try: back to every 5 s', r.kinds() === 'start,auto,auto' && !r.a.resting(), r.kinds());
  await r.run(10000);
  t.check('…5 s apart', r.kinds() === 'start,auto,auto,auto,auto', r.kinds());

  r = rig({ seconds: 5 });
  await r.a.request('start');
  await r.run(1000);
  r.game = false;
  await r.run(5 * REST_MS);
  t.check('no game window: no reads at all', r.kinds() === 'start', r.kinds());
  r.game = true;
  await r.run(1000);
  t.check('the game window back: one read at once', r.kinds() === 'start,recover', r.kinds());
  await r.run(5000);
  t.check('…then the interval again', r.kinds() === 'start,recover,auto', r.kinds());

  r = rig({ seconds: 5, result: 'error' });
  await r.a.request('start');
  r.game = false; await r.run(10000);
  r.game = true; await r.run(1000);
  t.check('game back but the connector still failing: the one read, then resting', r.kinds() === 'start,recover' && r.a.resting(), r.kinds());
  await r.run(30000);
  t.check('…no 5 s reads while failing', r.kinds() === 'start,recover', r.kinds());

  r = rig({ seconds: 5 });
  await r.a.request('start');
  r.game = false; await r.run(10000);
  r.game = true; r.t += 1000;
  await r.a.request('manual');
  await r.a.tick();
  t.check('the game back within 5 s of a read: the recover read waits for the cool-down', r.kinds() === 'start,manual', r.kinds());
  await r.run(5000);
  t.check('…then comes', r.kinds() === 'start,manual,recover', r.kinds());

  r = rig({ seconds: 5 });
  await r.a.request('start');
  r.hidden = true;
  await r.run(30000);
  t.check('hidden (☰ 숨기기): no auto reads', r.kinds() === 'start', r.kinds());
  r.hidden = false;
  await r.run(1000);
  t.check('shown again: reads at once (the interval long past)', r.kinds() === 'start,auto', r.kinds());

  r = rig();
  r.a = create({ now: () => r.t, seconds: () => 5, game: () => true, read: () => Promise.reject(new Error('x')) });
  x = await r.a.request('start');
  t.check('a read that throws counts as an error (resting), not a crash', x.ran && x.status === 'error' && r.a.resting());

  process.exitCode = t.done() ? 0 : 1;
})().catch((error) => { console.error(error); process.exitCode = 1; });
