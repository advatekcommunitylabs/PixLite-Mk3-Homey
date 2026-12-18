import test from 'node:test';
import assert from 'node:assert/strict';
import { MK3, parseReply, query } from '../lib/discovery';
import { active, level, playback, actions, PixLite, solid, validateVersion } from '../lib/pixlite';
import { outputs, readings, change, readingLabel } from '../lib/readings';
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
  const cfg = { auxPort: { mode: ['DMX512In', 'DMX512Out', 'Disabled'] } };
  const dev = { pixPorts: 2, pwrBanksIn: 1, pwrOut: true, pwrPixVolts: false };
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
  assert.deepEqual(outputs(cfg), [2]);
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
