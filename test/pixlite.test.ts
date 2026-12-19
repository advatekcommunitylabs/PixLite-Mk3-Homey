import test from 'node:test';
import assert from 'node:assert/strict';
import { MK3, parseReply, query } from '../lib/discovery';
import {
  active,
  outputs,
  level,
  playback,
  actions,
  PixLite,
  solid,
  validateVersion,
} from '../lib/pixlite';
import { readings, change, readingLabel, showChoices, pickerChoices } from '../lib/readings';

test('picker starts with scenes and keeps similarly named playlists distinct', () => {
  assert.deepEqual(pickerChoices(['Homey Garden.pl', 'Amber.PL', 'Homey Garden.scn', 'Dusk.SCN']), [
    { id: 'Dusk.SCN', name: 'Dusk' },
    { id: 'Homey Garden.scn', name: 'Garden' },
    { id: 'Amber.PL', name: 'Playlist · Amber' },
    { id: 'Homey Garden.pl', name: 'Playlist · Garden' },
  ]);
  assert.deepEqual(pickerChoices(['Homey Garden.pl']), [
    { id: 'Homey Garden.pl', name: 'Playlist · Garden' },
  ]);
  assert.deepEqual(pickerChoices([]), []);
});

test('short show names preserve file IDs and distinguish duplicates', () => {
  assert.deepEqual(showChoices(['Homey Sunset.scn', 'Dusk.scn']), [
    { id: 'Dusk.scn', name: 'Dusk' },
    { id: 'Homey Sunset.scn', name: 'Sunset' },
  ]);
  for (const item of showChoices(['Dusk.scn', 'Dusk.pl', 'Homey Dusk.scn']))
    assert.equal(item.name, item.id);
});

test('show the current scene within a playlist while keeping the playlist selected', () => {
  const status = {
    ...scene,
    params: { op: 'File', file: 'Homey Garden.pl' },
    state: { file: 'Homey Dusk.scn', paus: true },
  };
  assert.equal(readings({}, {}, status, {}).now_playing.value, 'Dusk (Garden) (paused)');
  assert.equal(active(status), 'Homey Garden.pl');
  assert.equal(readings({}, {}, scene, {}).now_playing.value, 'Garden');
});
import { exchange } from '../lib/transport';

test('Flow choices describe the reading and its units', () => {
  assert.equal(readingLabel('measure_temperature.cpu'), 'CPU temperature (°C)');
  assert.equal(readingLabel('measure_voltage.bank1', 'Bank 1 voltage'), 'Bank 1 voltage (V)');
  assert.equal(readingLabel('aux_level.2', 'DMX 2 brightness'), 'DMX 2 brightness (%)');
});

const mac = '020000000001',
  ip = '192.0.2.10';
const connection = { ip, mac, https: true, user: 'oper' as const, auth: '' };
const version = {
  fwVer: '4.0.0',
  apiVer: [{ maj: 'v1', min: [0, 10] }],
  prodFamily: MK3,
  authReqd: false,
  operUser: { en: true, authReqd: false },
};
const scene = { mode: 'playback', params: { op: 'File', file: 'Garden.scn' }, state: {} };
test('discovery uses Mk3 scope and excludes previous MACs', () => {
  const b = query([mac]);
  assert.equal(b.length, 40);
  assert.equal(b.readUInt32BE(8), 0x12010101);
  assert.equal(b.readUInt32BE(12), MK3);
  assert.equal(b.readUInt16BE(32), 1);
  assert.equal(b.subarray(34).toString('hex'), mac);
});
test('accept a matching ADAR reply and ignore malformed or redirected replies', () => {
  const reply = Buffer.concat([
    Buffer.from('DiscProt'),
    Buffer.from('21020101', 'hex'),
    Buffer.from(
      JSON.stringify({
        ...version,
        hasWebIf: true,
        macAddr: mac,
        prodName: 'PixLite A4-S Mk3',
        ipAddr: ip,
      }),
    ),
  ]);
  assert.equal(parseReply(reply, ip)?.mac, mac);
  assert.equal(parseReply(reply, '192.0.2.11'), undefined);
  assert.equal(parseReply(reply.subarray(0, 21), ip), undefined);
});
test('check the firmware and numeric API range before pairing', () => {
  validateVersion(version, connection);
  for (const v of [
    { fwVer: '3.15.0' },
    { apiVer: [{ maj: 'v1', min: [0, 9] }] },
    { prodFamily: 0 },
  ]) {
    assert.throws(() => validateVersion({ ...version, ...v }, connection));
  }
});
test('never send credentials over plain HTTP', async () => {
  assert.throws(() =>
    validateVersion({ ...version, authReqd: true }, { ...connection, https: false }),
  );
  await assert.rejects(exchange({ ...connection, https: false, auth: 'x'.repeat(43) }));
});
test('scene recall preserves intensity, explicit 0 mutes first, 60% sets 153', () => {
  assert.deepEqual(playback('Garden.scn'), [
    { req: 'modePlayback', params: { op: 'File', file: 'Garden.scn', cnt: 0, fadeMs: 0 } },
  ]);
  assert.deepEqual(playback('Garden.scn', 0)[0], level(0));
  assert.equal((playback('Garden.pl', 0.6)[1].params.item as any[])[0].fc, 153);
  assert.throws(() => playback('../bad.scn'));
  assert.throws(() => playback('é'.repeat(31) + '.pl'));
});
test('top-level playlist remains active during a blank item', () => {
  assert.equal(
    active({ ...scene, params: { op: 'File', file: 'Evening.pl' }, state: { op: 'Blank' } }),
    'Evening.pl',
  );
  assert.equal(active({ ...scene, mode: 'live' }), '');
});
test('mode and priority actions stay independent', () => {
  assert.equal(actions.live.req, 'modeLive');
  assert.equal(actions.freeze.params.op, 'Freeze');
  assert.equal(actions.blank.params.op, 'Blank');
  assert.deepEqual(actions.yield_live.params.item, [{ out: 'Pix', op: 'Lo' }]);
});
test('solid colour preserves extra channels and does not set brightness', () => {
  assert.deepEqual(solid(0, 1, 'RGBWX', [0, 0, 0, 400, 20]).params.color, [65535, 0, 0, 400, 20]);
  assert.throws(() => solid(0, 1, 'unknown'));
});
test('power, DMX and live intensity follow hardware capabilities', () => {
  const cfg = { auxPort: { mode: ['DMX512In', 'DMX512Out', 'Off'] } };
  const dev = {
    prodName: 'PixLite A4-S Mk3',
    auxPorts: 3,
    pixPorts: 2,
    pwrBanksIn: 1,
    pwrOut: true,
    pwrPixVolts: false,
  };
  const status = {
    ...scene,
    outInt: [
      { out: 'Pix', fc: [51, 255], progPri: 'Lo' },
      { out: 'Aux:2', fc: [0, 204], progPri: 'Hi' },
    ],
  };
  const stats = {
    dev: { bankVolt: [12050], temp: { current: 38 } },
    pixData: { liveIntAv: true },
    pixPwrOuts: { stat: ['Inactv', 'OvrCur'], current: [0, 1200] },
  };
  const data = readings(dev, cfg, status, stats);
  assert.deepEqual(outputs(dev, cfg), [2]);
  assert.equal(data.dim.value, 0.2);
  assert.equal(data['aux_level.2'].value, 80);
  assert.equal(data['aux_level.1'], undefined);
  assert.equal(data['measure_temperature.cpu'].value, 38);
  assert.equal(data['measure_voltage.bank1'].value, 12.05);
  assert.equal(data['measure_voltage.pixel1'], undefined);
  assert.equal(data['measure_current.pixel2'].value, 1.2);
  assert.equal(data['port_fuse.pixel1'].value, 'Bank unpowered');
  assert.equal(data['port_fuse.pixel2'].value, 'Overcurrent trip');
  assert.equal(readings({}, cfg, status, stats)['port_fuse.pixel2'], undefined);
});
test('voltage, current and fuse readings are exclusive to A4-S even with unexpected API data', () => {
  const flags = { pixPorts: 4, pwrOut: true, pwrBanksIn: 1, pwrPixVolts: true };
  const stats = {
    dev: { bankVolt: [0] },
    pixPwrOuts: { current: [0], voltage: [12000], fuseGood: [false] },
  };
  for (const model of ['E4-S', 'E16-S', 'T8-S', 'T16X-S', 'Unknown']) {
    const data = readings({ ...flags, prodName: 'PixLite ' + model + ' Mk3' }, {}, scene, stats);
    assert.equal(
      Object.keys(data).some((k) => /^(measure_voltage|measure_current|port_fuse)/.test(k)),
      false,
    );
  }
  const data = readings({ ...flags, prodName: 'PixLite A4-S Mk3' }, {}, scene, stats);
  assert.equal(data['measure_voltage.bank1'].value, 0);
  assert.equal(data['measure_voltage.pixel1'].value, 12);
  assert.equal(data['measure_current.pixel1'].value, 0);
  assert.equal(data['port_fuse.pixel1'].value, 'Inactive');
  assert.equal(data['port_fuse.pixel2'], undefined);
  assert.equal(data['measure_current.pixel2'], undefined);
  assert.equal(data['measure_voltage.pixel2'], undefined);
});

test('model and port mode gate statistics requests and DMX readings', async () => {
  for (const model of ['A4-S', 'E4-S', 'E16-S', 'T8-S', 'T16X-S', 'Unknown']) {
    const dev = { prodName: 'PixLite ' + model + ' Mk3', macAddr: mac, auxPorts: 1, pwrOut: true };
    let paths: string[] = [];
    const client = new PixLite(connection, async (_, body) => {
      if (!body) return { resp: 'version', result: version };
      if (body.req === 'statisticRead') paths = (body.params as { path: string[] }).path;
      return { resp: body.req, id: body.id, result: { constant: { dev }, statistic: { dev: {} } } };
    });
    await client.identity();
    for (const mode of ['Off', 'DMX512In', 'DMX512Out']) {
      const config = { auxPort: { mode: [mode, 'DMX512Out'] } };
      const enabled = mode === 'DMX512Out';
      await client.statistics(config);
      assert.equal(paths.includes('pixPwrOuts'), model === 'A4-S');
      assert.equal(paths.includes('auxData'), enabled);
      assert.deepEqual(outputs(dev, config), enabled ? [1] : []);
      assert.deepEqual(outputs({ ...dev, auxPorts: 0 }, config), []);
      const status = { outInt: [{ out: 'Aux:1', progPri: 'Hi', fc: [0, 0] }] };
      const stats = { auxData: { overrun: [0], overrunDrop: [0] } };
      const data = readings(dev, config, status, stats);
      for (const id of ['aux_level.1', 'frame_drops.1', 'frame_overruns.1'])
        assert.equal(data[id]?.value, enabled ? 0 : undefined);
      const outage = readings({ ...dev, pixPorts: 4 }, config, {}, {}, [
        'frame_drops.1',
        'port_fuse.pixel1',
      ]);
      assert.equal(outage['frame_drops.1']?.value, enabled ? null : undefined);
      assert.equal(outage['port_fuse.pixel1']?.value, model === 'A4-S' ? null : undefined);
    }
  }
});

test('missing storage and unresolved live priority never imply no card or zero brightness', () => {
  const status = { outInt: [{ out: 'Pix', progPri: 'Lo', fc: [0, 255] }] };
  const data = readings({}, {}, status, {});
  assert.equal(data.show_storage.value, null);
  assert.equal(data.dim.value, null);
  assert.equal(data.onoff.value, null);
  assert.equal(readings({}, {}, { store: [] }, {}).show_storage.value, 'No card');
});

test('optional sensors require real samples, including DMX counters', () => {
  const dev = {
    prodName: 'PixLite A4-S Mk3',
    auxPorts: 1,
    pwrOut: true,
    pixPorts: 4,
    pwrBanksIn: 1,
  };
  const config = { auxPort: { mode: ['DMX512Out'] } };
  const data = readings(dev, config, scene, {
    dev: { bankVolt: null },
    pixPwrOuts: null,
    pixData: { overrun: 0 },
  });
  assert.equal(data.frame_overruns.value, 0);
  for (const id of [
    'measure_temperature.cpu',
    'measure_voltage.bank1',
    'measure_current.pixel1',
    'port_fuse.pixel1',
    'show_signal',
    'frame_drops',
    'frame_drops.1',
    'frame_overruns.1',
  ]) {
    assert.equal(data[id], undefined);
  }
});

test('counter events report deltas and ignore missing values and resets', () => {
  assert.equal(change('frame_drops', 22, 1), undefined);
  assert.equal(change('frame_drops', null, 23), undefined);
  assert.equal(change('frame_overruns.2', 2, 7)?.value, '5');
});

function mock(override: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const replies: Record<string, unknown> = {
    version: { result: version },
    constantRead: { result: { constant: { dev: { macAddr: mac } } } },
    statusRead: { result: { status: scene } },
    ...override,
  };
  const client = new PixLite(connection, async (_, body) => {
    const resp = body?.req ?? 'version';
    calls.push(resp);
    return { resp, id: body?.id, ...(replies[resp] as object) };
  });
  return { calls, client };
}
test('controller replacement prevents writes', async () => {
  const { client, calls } = mock({
    constantRead: { result: { constant: { dev: { macAddr: '020000000002' } } } },
  });
  await assert.rejects(client.run(playback('Garden.scn')), /identity/);
  assert.ok(!calls.includes('modePlayback'));
});
test('API error inside HTTP success stops the sequence', async () => {
  const { client, calls } = mock({ modePlayback: { err: { code: 16 } } });
  await assert.rejects(client.run(playback('Garden.scn', 0.5)), /16/);
  assert.ok(!calls.includes('progInt'));
});
test('a partial failure never restarts playback', async () => {
  const { client, calls } = mock({ progInt: { err: { code: 10 } } });
  await assert.rejects(client.run(playback('Garden.scn', 0.5)), /First action/);
  assert.equal(calls.filter((x) => x === 'modePlayback').length, 1);
});
test('stale or unconfirmed intensity blocks recall at zero', async () => {
  const { client, calls } = mock();
  await assert.rejects(client.run(playback('Garden.scn', 0)), /Mute/);
  assert.ok(!calls.includes('modePlayback'));
});
const recallOptions = { fadeMs: 1000, restore: 0.6, override: false };
function intensity(progPri: string, fc: number) {
  return { ...scene, outInt: [{ out: 'Pix', progPri, fc: [0, fc] }] };
}

test('native fade parameters leave explicit mute and DMX instant', () => {
  assert.deepEqual(level(0, 'Pix', 2000).params.item, [
    { out: 'Pix', op: 'HiSet', fc: 0, durMs: 2000 },
  ]);
  assert.equal(solid(0, 1, 'RGB', [], 750).params.fadeMs, 750);
  const [mute, play] = playback('Garden.scn', 0, 1000);
  assert.deepEqual(mute, level(0));
  assert.equal(play.params.fadeMs, 1000);
  assert.deepEqual(level(1, 'Aux:2').params.item, [
    { out: 'Aux:2', op: 'HiSet', fc: 255, durMs: 0 },
  ]);
});

test('identify a missing playlist scene without repeating controller error text', async () => {
  const state = { file: 'Dusk.scn', err: { code: 16, msg: 'internal' } };
  const status = { ...scene, params: { op: 'File', file: 'Night.pl' }, state };
  const { client, calls } = mock({ statusRead: { result: { status } } });
  await assert.rejects(
    client.recall('Night.pl', intensity('Hi', 0), recallOptions),
    /Missing scene \(Dusk.scn\)/,
  );
  assert.ok(!calls.includes('progInt'));
  assert.equal(readings({}, {}, status, {}).show_health.value, 'Missing scene (Dusk.scn)');
  state.file = '../Dusk.scn';
  assert.equal(
    readings({}, {}, status, {}).show_health.value,
    'Playback error. Check the selected file.',
  );
});

test('restore only after confirming the file and unchanged mute priority', async () => {
  const before = intensity('Hi', 0);
  for (const after of [before, intensity('Hi', 25), intensity('Lo', 0), scene]) {
    const { client, calls } = mock({ statusRead: { result: { status: after } } });
    await client.recall('Garden.scn', before, recallOptions);
    assert.equal(calls.includes('progInt'), after === before);
    if (after === before) assert.ok(calls.indexOf('statusRead') < calls.indexOf('progInt'));
  }
  const { client, calls } = mock();
  await assert.rejects(client.recall('Other.scn', before, recallOptions), /confirmed/);
  assert.ok(!calls.includes('progInt'));
});

test('a live blackout requires explicit override or a Flow level', async () => {
  const before = intensity('Lo', 0);
  for (const override of [false, true]) {
    for (const liveIntAv of [true, false, undefined]) {
      const { client, calls } = mock({
        statusRead: { result: { status: before } },
        statisticRead: { result: { statistic: { pixData: { liveIntAv } } } },
      });
      await client.recall('Garden.scn', before, { ...recallOptions, override });
      assert.equal(
        calls.includes('progInt'),
        liveIntAv === false || (liveIntAv === true && override),
      );
    }
  }
  const { client, calls } = mock();
  await client.recall('Garden.scn', before, { ...recallOptions, amount: 0.4 });
  assert.ok(calls.includes('progInt'));
});

test('recall during switch-off finishes muting before starting the new scene', async () => {
  const { client, calls } = mock({ statusRead: { result: { status: intensity('Hi', 0) } } });
  await client.recall('Garden.scn', intensity('Hi', 70), { ...recallOptions, fadingOff: true });
  assert.deepEqual(
    calls.filter((c) => c === 'modePlayback' || c === 'progInt'),
    ['progInt', 'modePlayback', 'progInt'],
  );
});

test('a missing card, unreadable response and empty card are distinct', async () => {
  await assert.rejects(mock({ fileList: { err: { code: 14 } } }).client.files(), /No memory card/);
  await assert.rejects(mock().client.files(), /unavailable/);
  assert.deepEqual(await mock({ fileList: { result: { files: [] } } }).client.files(), []);
});

test('maintenance requires Administrator access and never writes as Operator', async () => {
  const { client, calls } = mock();
  await assert.rejects(client.maintenance('identify'), /Administrator/);
  await assert.rejects(client.maintenance('indicators_off'), /Administrator/);
  assert.deepEqual(calls, []);
});

test('Identify is time limited and indicator changes only apply dev.indsEn', async () => {
  let enabled = true;
  const writes: object[] = [];
  const client = new PixLite({ ...connection, user: 'admin' }, async (_, body) => {
    assert.ok(body);
    if (body.req === 'configChange') {
      writes.push(body.params);
      enabled = false;
    } else if (body.req === 'identify') {
      assert.deepEqual(body.params, { duration: 10 });
    } else {
      assert.equal(body.req, 'configRead');
      assert.deepEqual(body.params, { path: ['dev.indsEn'] });
    }
    return {
      resp: body.req,
      id: body.id,
      result: { saved: false, config: { dev: { indsEn: enabled } }, status: { identify: 10 } },
    };
  });
  await client.maintenance('identify');
  await client.maintenance('indicators_off');
  await client.maintenance('indicators_off');
  assert.deepEqual(writes, [{ action: 'apply', config: { dev: { indsEn: false } } }]);
  await assert.rejects(client.maintenance('indicators_on'), /confirmed/);
});

test('password checks use the selected PixLite account', () => {
  const v = { ...version, authReqd: true };
  validateVersion(v, connection);
  assert.throws(() => validateVersion(v, { ...connection, user: 'admin' }), /password/);
  assert.throws(() => validateVersion(v, { ...connection, https: false }), /HTTPS/);
  assert.throws(
    () => validateVersion({ ...version, operUser: { en: true, authReqd: true } }, connection),
    /password/,
  );
});

test('A4-S groups each output with its fuse and keeps diagnostics last', () => {
  const dev = { prodName: 'PixLite A4-S Mk3', pwrOut: true, pixPorts: 4, pwrBanksIn: 1 };
  const stats = {
    dev: { temp: { current: 35 }, bankVolt: [12100] },
    pixPwrOuts: { current: [100, 200, 0, 400], stat: ['Good', 'Good', 'OvrCur', 'Good'] },
    pixData: { overrun: 15, overrunDrop: 0, inFrmRate: 30 },
  };
  const values = readings(dev, {}, {}, stats);
  assert.deepEqual(Object.keys(values).slice(2), [
    'show_mode',
    'now_playing',
    'measure_temperature.cpu',
    'measure_voltage.bank1',
    ...[1, 2, 3, 4].flatMap((n) => ['measure_current.pixel' + n, 'port_fuse.pixel' + n]),
    'measure_current.outputs',
    'show_health',
    'frame_overruns',
    'frame_drops',
    'show_signal',
    'show_storage',
  ]);
  assert.equal(values['measure_current.outputs'].value, 0.7);
  assert.equal(readingLabel('port_fuse.pixel3', values['port_fuse.pixel3'].title), 'Pixel 3 power');
  stats.pixPwrOuts.current.pop();
  assert.equal(readings(dev, {}, {}, stats)['measure_current.outputs'], undefined);
  assert.equal(
    readings(dev, {}, {}, stats, Object.keys(values))['measure_current.outputs'].value,
    null,
  );
  const e16 = readings({ prodName: 'PixLite E16-S Mk3' }, {}, {}, stats);
  assert.deepEqual(Object.keys(e16).slice(2), [
    'show_mode',
    'now_playing',
    'measure_temperature.cpu',
    'show_health',
    'frame_overruns',
    'frame_drops',
    'show_signal',
    'show_storage',
  ]);
});
