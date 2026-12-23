import assert from 'node:assert/strict';
import test from 'node:test';
import Module from 'node:module';
import { existsSync } from 'node:fs';
import { PixLite } from '../lib/pixlite';
import { pairingIcon } from '../drivers/pixlite/pairing-icon';
import { basename } from 'node:path';

test('only matching model artwork replaces the default strip', () => {
  const fallback = { iconOverride: 'light-led-strip', icon: '/pixel-strip.svg' };
  for (const model of ['A4-S', 'E4-S', 'E16-S', 'T8-S', 'T16X-S']) {
    const file = `model-${model.toLowerCase()}.svg`;
    const info = { prodName: `PixLite ${model} Mk3` };
    assert.deepEqual(pairingIcon(info, path => basename(String(path)) === file), { icon: '/' + file });
    assert.deepEqual(pairingIcon(info, () => false), fallback);
  }
  assert.deepEqual(pairingIcon({ prodName: 'unknown' }, () => true), fallback);
});

// Run the real session handlers without a Homey or a controller.
function pairing(existing = false) {
  const loader = Module as any;
  const load = loader._load;
  let Driver;
  try {
    loader._load = function (name: string, ...args: unknown[]) {
      if (name === 'homey') return { Driver: class {} };
      return load.call(this, name, ...args);
    };
    Driver = require('../drivers/pixlite/driver');
  } finally {
    loader._load = load;
  }
  const driver = new Driver();
  driver.manifest = { capabilities: ['onoff', 'dim'] };
  const known = { getData: () => ({ id: '02000000AABB' }), reconnect: async () => {} };
  const handlers: Record<string, Function> = {};
  const session = { setHandler: (key: string, fn: Function) => (handlers[key] = fn) };
  driver.getDevices = () => [known];
  driver.onPairListDevices = async () =>
    ['02000000AABB', '02000000CCDD'].map((id, i) => ({
      data: { id },
      name: 'PixLite A4-S Mk3',
      store: { ip: '192.0.2.' + (i + 1) },
    }));
  if (existing) driver.onRepair(session, known);
  else driver.onPair(session);
  return handlers;
}

test('discovery puts unpaired units first, including identical models', async () => {
  const devices = await pairing().scan();
  assert.deepEqual(devices.map((d: any) => [d.mac, d.paired]), [
    ['02000000CCDD', false],
    ['02000000AABB', true],
  ]);
});

test('manual entry blocks paired MACs before credentials or network access', async () => {
  const { connect } = pairing();
  for (const mac of ['02000000AABB', '02:00:00:00:aa:bb', '02-00-00-00-AA-BB'])
    await assert.rejects(connect({ mac, ip: '192.0.2.99' }), /Already paired/);
});

test('repair allows only the original controller, including at a new address', async () => {
  const { scan, connect } = pairing(true);
  const devices = await scan();
  assert.equal(devices.length, 1);
  assert.equal(devices[0].paired, false);
  await assert.rejects(connect({ mac: '02000000CCDD' }), /Check the MAC/);
  await assert.rejects(connect({ mac: '02000000AABB', ip: '192.0.2.99' }), /Choose a PixLite account/);
});

test('new Mk3 devices request the expected icon, while Repair leaves the tile alone', async (t) => {
  const input = { mac: '02000000CCDD', ip: '192.0.2.2', user: 'admin', https: true };
  let model = '';
  t.mock.method(PixLite.prototype, 'identity', async () => ({ prodName: model }));
  t.mock.method(PixLite.prototype, 'status', async () => ({ mode: 'live', status: 'Normal' }));
  t.mock.method(PixLite.prototype, 'config', async () => ({
    dev: { nickname: 'Garden Lights' }, pix: { colorType: 'RGB' },
  }));
  t.mock.method(PixLite.prototype, 'statistics', async () => ({}));
  const { connect } = pairing();
  for (const code of ['A4-S', 'E4-S', 'E16-S', 'T8-S', 'T16X-S']) {
    model = `PixLite ${code} Mk3`;
    const device = await connect(input);
    assert.equal(device.name, 'Garden Lights');
    const asset = `/model-${code.toLowerCase()}.svg`;
    const supplied = existsSync('drivers/pixlite/assets' + asset);
    assert.equal(device.iconOverride, supplied ? undefined : 'light-led-strip');
    assert.equal(device.icon, supplied ? asset : '/pixel-strip.svg');
    assert.ok(existsSync('drivers/pixlite/assets' + device.icon));
  }
  assert.equal(await pairing(true).connect({ ...input, mac: '02000000AABB' }), null);
});
