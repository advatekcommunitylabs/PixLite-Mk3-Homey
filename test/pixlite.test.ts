import test from 'node:test';
import assert from 'node:assert/strict';
import { MK3, parseReply, query } from '../lib/discovery';
import {
  active,
  auxLiveState,
  flowBrightness,
  intensityState,
  outputs,
  level,
  playback,
  actions,
  PixLite,
  solid,
  validateVersion,
} from '../lib/pixlite';
import {
  readings,
  change,
  displayTitle,
  readingLabel,
  showChoices,
  pickerChoices,
  pickerSelection,
  MinuteCounter,
  isDetail,
  powerNote,
  outputWarning,
} from '../lib/readings';

test('power labels fit the settings row and distinguish LED loads from controller limits', () => {
  for (const [model, expected] of [
    ['A4-S', 'LEDs powered by PixLite only'],
    ['E4-S', 'Controller only (2.5 W max)'],
    ['E16-S', 'Controller only (3.5 W max)'],
    ['T8-S', 'Wattage not specified'],
    ['T16X-S', 'Wattage not specified'],
  ]) {
    const note = powerNote({ prodName: `PixLite ${model} Mk3`, pwrOut: model === 'A4-S' });
    assert.equal(note, expected);
    assert.ok(note.length <= 30);
  }
  assert.equal(powerNote({ prodName: 'A4-S' }), 'Wattage not specified');
});

test('compact view keeps playback and essentials without hiding lighting controls', () => {
  const ids = [
    'show_mode',
    'now_playing',
    'measure_temperature.cpu',
    'measure_voltage.bank1',
    'measure_current.pixel1',
    'port_fuse.pixel1',
    'measure_voltage.pixel1',
    'output_fps',
    'output_fps.1',
    'measure_current.outputs',
    'show_health',
    'show_signal',
    'show_storage',
    'frame_drops',
    'frame_overruns',
    'frame_drops.1',
    'frame_overruns.1',
    'aux_level.1',
  ];
  assert.deepEqual(
    ids.filter((id) => !isDetail(id)),
    [
      'show_mode',
      'now_playing',
      'measure_temperature.cpu',
      'measure_voltage.bank1',
      'measure_current.outputs',
      'show_health',
      'aux_level.1',
    ],
  );
});

test('a tripped fuse takes priority over blanking and clears on recovery', () => {
  const fuses = new Map([['port_fuse.pixel3', 'Overcurrent trip']]);
  assert.equal(outputWarning(fuses, 'Blank'), 'Fuse tripped on output 3.');
  fuses.set('port_fuse.pixel3', 'Active');
  assert.match(outputWarning(fuses, 'Blank')!, /Choose a scene/);
  assert.equal(outputWarning(fuses, 'Scene'), null);
});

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
  assert.equal(readings({}, {}, status, {}).now_playing.value, 'Dusk (paused)');
  assert.equal(active(status), 'Homey Garden.pl');
  const files = ['Homey Garden.pl', 'Homey Dusk.scn'];
  for (const type of ['scene', 'playlist']) {
    assert.equal(pickerSelection(type, files, status), 'Homey Garden.pl');
    assert.equal(pickerSelection(type, [], status), 'none');
  }
  status.state.file = 'Other.scn';
  assert.equal(pickerSelection('scene', files, status), 'Homey Garden.pl');
  status.params.file = 'Homey Dusk.scn';
  assert.equal(pickerSelection('scene', files, status), 'Homey Dusk.scn');
  assert.equal(pickerSelection('playlist', files, status), 'none');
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
test('new brightness cards open at 100% and saved values keep their scale', () => {
  const cards = require('../drivers/pixlite/driver.flow.compose.json').actions;
  for (const id of ['play_scene_level', 'play_playlist_level', 'dmx']) {
    const card = cards.find((item: { id: string }) => item.id === id);
    assert.ok(card.titleFormatted.en.endsWith('[[level]] brightness'));
    const arg = card.args[1];
    assert.equal(arg.name, 'level');
    assert.equal(arg.value, 100);
    assert.equal(arg.label, '%');
    assert.equal(arg.labelMultiplier, 1);
    assert.deepEqual([arg.min, arg.max, arg.step], [0, 100, 1]);
    assert.equal(flowBrightness(arg.value), 1);
  }
  assert.equal(flowBrightness(0), 0);
  assert.equal(flowBrightness(37), 0.37);
  for (const bad of [null, undefined, '', false, NaN, -1, 101])
    assert.throws(() => flowBrightness(bad));
});

test('solid colour uses exactly the configured channels, independent of brightness', () => {
  const full = [0, 65535, 0, 400, 20];
  for (const type of ['RGB', 'RGBW', 'RGBWX']) {
    const cmd = solid(1 / 3, 1, type, full, 1000);
    assert.deepEqual(cmd.params.color, full.slice(0, type.length));
    assert.equal(cmd.params.colorRes, '16Bit');
    assert.equal(cmd.params.fadeMs, 1000);
    assert.deepEqual(
      solid(0, 0, type).params.color,
      [65535, 65535, 65535, 0, 0].slice(0, type.length),
    );
  }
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
      const stats = { auxData: { overrun: [0], overrunDrop: [0], outFrmRate: [45] } };
      const data = readings(dev, config, status, stats);
      assert.equal(data['output_fps.1']?.value, enabled ? 45 : undefined);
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

test('initial intensity follows the active source, including a live blackout', () => {
  for (const [progPri, liveIntAv, live, expected, source] of [
    ['Lo', true, 51, 0.2, 'Live input'],
    ['Lo', true, 0, 0, 'Live input'],
    ['Lo', false, 51, 0.8, 'Programmed'],
    ['Hi', true, 51, 0.8, 'Programmed'],
    ['Hi', undefined, 51, 0.8, 'Programmed'],
  ] as const) {
    const status = { outInt: [{ out: 'Pix', progPri, fc: [live, 204] }] };
    const stats = { pixData: { liveIntAv } };
    assert.deepEqual(intensityState(status, stats), { dim: expected, source });
    const data = readings({}, {}, status, stats);
    assert.equal(data.dim.value, expected);
    assert.equal(data.onoff.value, expected > 0);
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

test('Identify is temporary and each LED change saves only one field and reads it back', async () => {
  let enabled = true;
  const writes: object[] = [];
  const requests: string[] = [];
  const client = new PixLite({ ...connection, user: 'admin' }, async (_, body) => {
    assert.ok(body);
    requests.push(body.req);
    if (body.req === 'configChange') {
      writes.push(body.params);
      enabled = !enabled;
    } else if (body.req === 'identify') {
      assert.deepEqual(body.params, { duration: 10 });
    } else {
      assert.equal(body.req, 'configRead');
      assert.deepEqual(body.params, { path: ['dev.indsEn', 'dev.nickname'] });
    }
    return {
      resp: body.req,
      id: body.id,
      result: { saved: true, config: { dev: { indsEn: enabled } }, status: { identify: 10 } },
    };
  });
  await client.maintenance('identify');
  await client.maintenance('indicators_off');
  await client.maintenance('indicators_off');
  await client.maintenance('indicators_on');
  assert.deepEqual(writes, [
    { action: 'save', config: { dev: { indsEn: false } } },
    { action: 'save', config: { dev: { indsEn: true } } },
  ]);
  assert.deepEqual(requests, [
    'identify',
    'configRead', 'configChange', 'configRead',
    'configRead',
    'configRead', 'configChange', 'configRead',
  ]);
});

function e16TestClient(ipMode = 'DHCP/AutoIP', editAt = 0, prodName = 'PixLite E16-S Mk3') {
  let mode = 'playback', enabled = true, reads = 0;
  const writes: object[] = [];
  const net = { ipMode, staticIpAddr: '192.0.2.2', staticNetmask: '255.255.255.0', staticGateway: '192.0.2.1' };
  const usrTags = [{ name: 'Room', type: 'Cinema' }];
  const client = new PixLite({ ...connection, user: 'admin' }, async (_, body) => {
    if (!body) return { resp: 'version', result: version };
    const dev = { prodName, macAddr: mac };
    if (body.req === 'configRead') {
      assert.deepEqual(body.params, { path: ['net', 'dev.nickname', 'dev.indsEn', 'dev.usrTags'] });
      reads++;
    } else if (body.req === 'configChange') {
      writes.push(body.params);
      enabled = false;
    } else assert.ok(['constantRead', 'statusRead'].includes(body.req));
    const result = {
      constant: { dev }, status: { mode }, saved: true,
      config: { net, dev: { indsEn: enabled, nickname: 'Cinema Lights', usrTags: reads === editAt ? [] : usrTags, user: [] } },
    };
    return { resp: body.req, id: body.id, result };
  });
  return {client, writes, net, usrTags, record: () => {mode = 'record';}};
}

test('short model names use the same indicator safeguards and power limits', async () => {
  const prodName = ' e16-s ';
  const { client, writes } = e16TestClient('DHCP/AutoIP', 0, prodName);
  await client.identity();
  await client.maintenance('indicators_off');
  assert.equal(writes.length, 1);
  assert.equal(powerNote({ prodName }), 'Controller only (3.5 W max)');
  for (const name of ['E16-S Mk2', 'E16-S Plus', 'A4-SX', null, 16]) {
    assert.equal(powerNote({ prodName: name }), 'Wattage not specified');
  }
  assert.equal(powerNote({ prodName: 'A4-SX', pwrOut: true }), 'Wattage not specified');
});

test('E16-S saves the System page fields without changing playback or sending users', async () => {
  for (const ipMode of ['DHCP/AutoIP', 'Static']) {
    const {client, writes, net, usrTags} = e16TestClient(ipMode);
    await client.identity();
    await client.maintenance('indicators_on');
    await client.maintenance('indicators_off');
    assert.deepEqual(writes, [{action:'save', config: {
      net: ipMode === 'Static' ? net : {ipMode},
      dev: {nickname: 'Cinema Lights', indsEn:false, usrTags},
    }}]);
  }
});

test('E16-S refuses recording, incomplete settings and concurrent edits', async () => {
  const {client, writes, record} = e16TestClient();
  await client.identity();
  record();
  await assert.rejects(client.maintenance('indicators_off'), /Recording/);
  assert.deepEqual(writes, []);
  for (const example of [e16TestClient('unknown'), e16TestClient('Static', 2)]) {
    await example.client.identity();
    await assert.rejects(example.client.maintenance('indicators_off'), /verify|changed/);
    assert.equal(example.writes.length, 0);
  }
  const changed = e16TestClient('Static', 3);
  await changed.client.identity();
  await assert.rejects(changed.client.maintenance('indicators_off'), /during save/);
  assert.equal(changed.writes.length, 1);
});

test('delayed indicator confirmation retries only the read', async () => {
  let writes = 0, reads = 0;
  const client = new PixLite({ ...connection, user: 'admin' }, async (_, body) => {
    assert.ok(body);
    if (body.req === 'configChange') writes++;
    else reads++;
    const result = { saved: reads !== 2, config: { dev: { indsEn: reads >= 3 } } };
    return { resp: body.req, id: body.id, result };
  });
  await client.maintenance('indicators_on');
  assert.equal(writes, 1);
  assert.equal(reads, 3);
});

test('a disconnect or nickname change during save cannot report success or repeat the write', async () => {
  for (const disconnected of [true, false]) {
    let writes = 0;
    const client = new PixLite({ ...connection, user: 'admin' }, async (_, body) => {
      assert.ok(body);
      if (body.req === 'configChange') {
        writes++;
        if (disconnected) throw Error('PixLite connection closed.');
      }
      const dev = { indsEn: !!writes, nickname: writes ? 'PixLite E16-S Mk3' : 'Cinema Lights' };
      return { resp: body.req, id: body.id, result: { saved: true, config: { dev } } };
    });
    await assert.rejects(client.maintenance('indicators_on'), /during save/);
    assert.equal(writes, 1);
  }
});

test('indicator changes never commit pending or unknown configuration', async () => {
  for (const [saved, indsEn] of [[false, false], [undefined, false], [true, undefined]]) {
    const calls: string[] = [];
    const client = new PixLite({ ...connection, user: 'admin' }, async (_, body) => {
      assert.ok(body);
      calls.push(body.req);
      return { resp: body.req, id: body.id, result: { saved, config: { dev: { indsEn } } } };
    });
    await assert.rejects(client.maintenance('indicators_on'), /unsaved changes|Cannot verify/);
    assert.deepEqual(calls, ['configRead']);
  }
});

test('indicator saves require the requested state and a saved configuration on readback', async () => {
  for (const [saved, indsEn] of [[false, true], [true, false]]) {
    let writes = 0;
    const client = new PixLite({ ...connection, user: 'admin' }, async (_, body) => {
      assert.ok(body);
      if (body.req === 'configChange') writes++;
      const result = writes && body.req === 'configRead'
        ? { saved, config: { dev: { indsEn } } }
        : { saved: true, config: { dev: { indsEn: writes > 0 } } };
      return { resp: body.req, id: body.id, result };
    });
    await assert.rejects(client.maintenance('indicators_on'), /Could not confirm/);
    assert.equal(writes, 1);
  }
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
    'show_health',
    'measure_voltage.bank1',
    'measure_current.outputs',
    ...[1, 2, 3, 4].flatMap((n) => ['measure_current.pixel' + n, 'port_fuse.pixel' + n]),
    'frame_overruns',
    'frame_drops',
    'show_signal',
    'show_storage',
    'pixel_watts',
    ...[1, 2, 3, 4].map((n) => 'pixel_watts.pixel' + n),
  ]);
  assert.equal(values.pixel_watts.value, 8.47);
  assert.equal(values['pixel_watts.pixel1'].value, 1.21);
  assert.equal(values['pixel_watts.pixel3'].value, 0);
  assert.equal(values['measure_current.outputs'].value, 0.7);
  assert.equal(readingLabel('port_fuse.pixel3', values['port_fuse.pixel3'].title), 'Pixel 3 power');
  stats.pixPwrOuts.current.pop();
  assert.equal(readings(dev, {}, {}, stats, Object.keys(values)).pixel_watts.value, null);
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
    'measure_power',
  ]);
});

test('fixed controller estimates require a documented watt rating, even when dimmed', () => {
  for (const [prodName, watts] of [
    ['E4-S', 2.5],
    ['PixLite E16-S Mk3', 3.5],
    ['T8-S', undefined],
    ['T16X-S', undefined],
    ['A4-S', undefined],
    ['E4-S Mk2', undefined],
    ['Other', undefined],
  ] as const) {
    for (const level of [0, 127, 255]) {
      const status = { outInt: [{ out: 'Pix', progPri: 'Hi', fc: [0, level] }] };
      assert.equal(readings({ prodName }, {}, status, {}).measure_power?.value, watts);
    }
  }
});

test('LED estimates use matching measurements and never guess a missing voltage or current', () => {
  const dev = { prodName: 'A4-S', pwrOut: true, pixPorts: 4, pwrBanksIn: 1, pwrPixVolts: true };
  const stats = {
    dev: { bankVolt: [12000] },
    pixPwrOuts: { voltage: [11000, 11500, 12000, 12000], current: [1000, 2000, 0, 0] },
  };
  const sample = () => readings(dev, {}, {}, stats);
  assert.equal(sample().pixel_watts.value, 34);
  assert.equal(sample().measure_power, undefined);
  stats.pixPwrOuts.voltage.pop();
  assert.equal(sample().pixel_watts, undefined);
  dev.pwrPixVolts = false;
  assert.equal(sample().pixel_watts.value, 36);
  stats.pixPwrOuts.current[0] = -1;
  assert.equal(sample().pixel_watts, undefined);
  stats.pixPwrOuts.current[0] = 0;
  dev.pwrBanksIn = 2;
  assert.equal(sample().pixel_watts, undefined);
});

test('CPU usage and output speed are independent of temperature and input rate', () => {
  const v = readings({}, {}, {}, { dev: { cpu: 82 }, pixData: { inFrmRate: 30, outFrmRate: 34 } });
  assert.equal(v.controller_cpu.value, 82);
  assert.equal(v.show_signal.value, 30);
  assert.equal(v.output_fps.value, 34);
  assert.equal(readings({}, {}, {}, { dev: { cpu: 101 } }).controller_cpu, undefined);
  const absent = readings({}, {}, {}, {}, Object.keys(v));
  assert.equal(absent.controller_cpu.value, null);
  assert.equal(absent.output_fps.value, null);
});

test('Insights reports new events per minute, including quiet windows', () => {
  const counter = new MinuteCounter();
  for (let i = 0; i < 60; i += 2) assert.equal(counter.sample(12000 + i, i * 1000), null);
  assert.equal(counter.sample(12061, 61000), 60);
  for (let i = 63; i < 121; i += 2) assert.equal(counter.sample(12061, i * 1000), 60);
  assert.equal(counter.sample(12061, 121000), 0);
});
test('counter resets, missing samples and long gaps cannot create Insights spikes', () => {
  for (const [value, time] of [
    [2, 61000],
    [null, 61000],
    [900, 90000],
    [100, 50000],
  ] as const) {
    const counter = new MinuteCounter();
    for (let i = 0; i <= 60; i += 5) counter.sample(100 + i, i * 1000);
    assert.equal(counter.sample(value, time), null);
    assert.equal(counter.sample(1000, time + 1000), null);
  }
});

test('Insights groups power readings by output and leaves Flow tokens intact', () => {
  const data = readings(
    { prodName: 'A4-S', pwrOut: true, pixPorts: 4, pwrBanksIn: 1 },
    {},
    {},
    { dev: { bankVolt: [12000] }, pixPwrOuts: { current: [0, 500, 1000, 0] } },
  );
  const titles = Object.entries(data)
    .map(([id, r]) => displayTitle(id, r.title))
    .filter((t) => t?.startsWith('Power · '))
    .sort();
  assert.deepEqual(titles, [
    'Power · All LEDs (est.)',
    'Power · Bank 1 voltage',
    ...[1, 2, 3, 4].flatMap((n) => [
      'Power · Output ' + n + ' LEDs (est.)',
      'Power · Output ' + n + ' current',
    ]),
    'Power · Total output current',
  ]);
  assert.equal(
    readingLabel('measure_current.pixel1', data['measure_current.pixel1'].title),
    'Pixel 1 current (A)',
  );
});

test('detailed DMX rate follows the physical output index, including a stopped output', () => {
  const dev = { auxPorts: 3 };
  const config = { auxPort: { mode: ['DMX512In', 'DMX512Out', 'Disabled'] } };
  const data = readings(dev, config, {}, { auxData: { outFrmRate: [42, 0, 44] } });
  assert.deepEqual(
    Object.keys(data).filter((k) => k.startsWith('output_fps.')),
    ['output_fps.2'],
  );
  assert.equal(data['output_fps.2'].value, 0);
  assert.equal(isDetail('output_fps.2'), true);
  assert.equal(displayTitle('output_fps.2'), 'DMX 2 output rate');
  assert.equal(readings(dev, config, {}, {}, Object.keys(data))['output_fps.2'].value, null);
  assert.equal(
    readings(dev, { auxPort: { mode: ['Disabled', 'DMX512In'] } }, {}, {}, Object.keys(data))[
      'output_fps.2'
    ],
    undefined,
  );
});

test('DMX yield releases only the chosen port and checks its priority', async () => {
  const { client, calls } = mock({
    statusRead: {
      result: {
        status: {
          mode: 'live',
          outInt: [
            { out: 'Pix', progPri: 'Lo' },
            { out: 'Aux:2', progPri: 'Hi' },
          ],
        },
      },
    },
  });
  await assert.rejects(client.yieldDmx(0), /Choose a DMX output/);
  assert.equal(calls.length, 0);
  await assert.rejects(client.yieldDmx(2), /could not be confirmed/);
  const commands: unknown[] = [];
  const peer = new PixLite(connection, async (_, body) => {
    const resp = body?.req ?? 'version';
    if (resp === 'progInt') commands.push(body?.params);
    const result =
      resp === 'version'
        ? version
        : resp === 'constantRead'
          ? { constant: { dev: { macAddr: mac } } }
          : { status: { mode: 'live', outInt: [{ out: 'Aux:2', progPri: 'Lo' }] } };
    return { resp, id: body?.id, result };
  });
  await peer.yieldDmx(2);
  assert.deepEqual(commands, [{ item: [{ out: 'Aux:2', op: 'Lo' }] }]);
});

test('DMX handback follows each configured output independently of signal presence', () => {
  const cfg = {
    auxPort: { mode: ['DMX512In', 'DMX512Out', 'DMX512Out'], liveIntSrc: ['sACN', 'Art-Net', ''] },
  };
  const status = {
    outInt: [
      { out: 'Aux:2', progPri: 'Hi' },
      { out: 'Aux:1', progPri: 'Hi' },
      { out: 'Aux:3', progPri: 'Hi' },
    ],
  };
  const stats = { auxData: { liveIntAv: [true, false, true] } };
  const state = (n: number) => auxLiveState(cfg, status, stats, n);
  assert.equal(state(1), undefined);
  assert.equal(state(3), undefined);
  assert.equal(state(2), 'manualSilent');
  stats.auxData.liveIntAv[1] = true;
  assert.equal(state(2), 'manual');
  status.outInt[0].progPri = 'Lo';
  cfg.auxPort.liveIntSrc[1] = 'Aux:1d';
  assert.equal(state(2), undefined);
  for (const src of ['sACN', 'Art-Net', 'Aux', 'Aux:1', 'Aux:10']) {
    cfg.auxPort.liveIntSrc[1] = src;
    assert.equal(state(2), 'live');
  }
  assert.equal(auxLiveState(cfg, status, {}, 2), undefined);
  stats.auxData.liveIntAv[1] = false;
  assert.equal(state(2), 'waiting');
  cfg.auxPort.mode[1] = 'Disabled';
  assert.equal(state(2), undefined);
  assert.equal(auxLiveState({}, status, stats, 2), undefined);
});

test('detailed readings compare outputs in port order before faults and input', () => {
  const dev = { auxPorts: 3 };
  const config = { auxPort: { mode: ['DMX512Out', 'DMX512In', 'DMX512Out'] } };
  const stats = {
    pixData: { inFrmRate: 30, outFrmRate: 34, overrun: 2, overrunDrop: 0 },
    auxData: { outFrmRate: [1, 99, 0], overrun: [0, 8, 1], overrunDrop: [0, 2, 0] },
  };
  const data = readings(dev, config, {}, stats);
  const ids = Object.keys(data);
  assert.deepEqual(ids.filter(isDetail), [
    'output_fps',
    'output_fps.1',
    'output_fps.3',
    'frame_overruns',
    'frame_drops',
    'frame_overruns.1',
    'frame_drops.1',
    'frame_overruns.3',
    'frame_drops.3',
    'show_signal',
    'show_storage',
  ]);
  assert.deepEqual(
    ids.filter((id) => id.startsWith('output_fps')).map((id) => data[id].value),
    [34, 1, 0],
  );
  assert.equal(data.show_signal.value, 30);
  const missing = readings(dev, config, {}, {}, ids);
  for (const id of ['output_fps', 'output_fps.1', 'output_fps.3', 'show_signal'])
    assert.equal(missing[id].value, null);
  assert.deepEqual(readings(dev, config, {}, stats, ids), data);
});

test('fault charts log the first quiet minute, a fault and recovery', () => {
  const counter = new MinuteCounter();
  for (let second = 0; second <= 180; second += 5) {
    const sample = counter.sample(second < 75 ? 10 : 11, second * 1000);
    assert.equal(sample, second < 60 ? null : second >= 120 && second < 180 ? 1 : 0);
  }
  assert.equal(counter.sample(12, 195001), null);
});
