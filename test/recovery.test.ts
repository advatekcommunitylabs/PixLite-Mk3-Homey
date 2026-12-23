import test from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import { AccessError, SessionLost } from '../lib/transport';

function fixture() {
  const loader = Module as any;
  const load = loader._load;
  try {
    loader._load = function (name: string, ...args: unknown[]) {
      if (name === 'homey') return { Device: class {} };
      return load.call(this, name, ...args);
    };
    const Device = require('../drivers/pixlite/device');
    const device = new Device();
    const timers: number[] = [];
    const states: boolean[] = [];
    Object.assign(device, {
      api: { connection: { https: true }, sampleSeconds: 2 },
      homey: { setTimeout: (_fn: Function, ms: number) => timers.push(ms) },
      trigger: async () => {},
      setAvailable: async () => states.push(true),
      setUnavailable: async () => states.push(false),
    });
    return { device, timers, states };
  } finally {
    loader._load = load;
  }
}

test('a lost initial read retries once and stays online', async () => {
  const { device, timers, states } = fixture();
  let calls = 0;
  device.refresh = async () => {
    if (++calls === 1) throw new SessionLost();
    await device.connection(true);
  };
  await device.poll();
  assert.equal(calls, 2);
  assert.deepEqual(states, [true]);
  assert.deepEqual(timers, [2000]);
});

test('a failed poll retries the saved address first and resumes normal sampling', async () => {
  const { device, timers, states } = fixture();
  device.online = true;
  device.refresh = async () => { throw new SessionLost(); };
  await device.poll();
  assert.deepEqual(states, []);
  await device.poll();
  device.refresh = async () => device.connection(true);
  await device.poll();
  assert.deepEqual(states, [false, true]);
  assert.deepEqual(timers, [3000, 3000, 2000]);
});

test('Homey must accept availability before it is cached', async () => {
  const { device, states } = fixture();
  device.online = false;
  const set = device.setAvailable;
  device.setAvailable = async () => { throw Error('Homey busy'); };
  await assert.rejects(device.connection(true), /busy/);
  assert.equal(device.online, false);
  device.setAvailable = set;
  await device.connection(true);
  assert.deepEqual(states, [true]);
});

test('credential failures wait for Repair without repeated sign-in attempts', async () => {
  const { device, timers } = fixture();
  let reads = 0;
  device.refresh = async () => { reads++; throw new AccessError(); };
  await device.poll();
  await device.poll();
  assert.equal(reads, 1);
  assert.deepEqual(timers, [30000, 30000]);
});

test('a successful confirmation avoids a false offline Flow', async () => {
  const { device, timers, states } = fixture();
  device.online = true;
  device.refresh = async () => { throw new SessionLost(); };
  await device.poll();
  device.refresh = async () => device.connection(true);
  await device.poll();
  assert.deepEqual(states, []);
  assert.deepEqual(timers, [3000, 2000]);
  assert.equal(device.confirmLoss, false);
});
