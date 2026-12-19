import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import dgram from 'node:dgram';
import os from 'node:os';
import { discover, deviceIcon, MK3 } from '../lib/discovery';

test('pairing selects the controller outline and falls back to the default', () => {
  assert.equal(deviceIcon('PixLite A4-S Mk3', 'auto'), '/icon.svg');
  assert.equal(deviceIcon('PixLite E4-S Mk3', 'auto'), '/e4-s.svg');
  assert.equal(deviceIcon('PixLite E16-S Mk3', 'auto'), '/e16-s.svg');
  assert.equal(deviceIcon('PixLite T8-S Mk3', 'auto'), '/transmitter.svg');
  assert.equal(deviceIcon('PixLite T16X-S Mk3', 'auto'), '/transmitter.svg');
  assert.equal(deviceIcon('Unknown Mk3', 'auto'), '/icon.svg');
});

test('pairing defaults to sparkling pixels and rejects arbitrary paths', () => {
  assert.equal(deviceIcon('PixLite E4-S Mk3'), '/pixel-matrix.svg');
  assert.equal(deviceIcon('PixLite E4-S Mk3', 'strip'), '/pixel-strip.svg');
  assert.equal(deviceIcon('PixLite E4-S Mk3', 'matrix'), '/pixel-matrix.svg');
  assert.equal(deviceIcon('PixLite E4-S Mk3', '../other.svg'), '/pixel-matrix.svg');
});

test('the socket that joins the reply group also sends the scan and closes on cancellation', async (t) => {
  const socket = Object.assign(new EventEmitter(), {
    bind: (_port: number, _host: string, ready: () => void) => queueMicrotask(ready),
    addMembership: t.mock.fn(),
    setMulticastInterface: t.mock.fn(),
    setMulticastTTL: t.mock.fn(),
    setBroadcast: t.mock.fn(),
    close: t.mock.fn(),
    send: t.mock.fn(),
  });
  t.mock.method(os, 'networkInterfaces', () => ({
    lan: [{ address: '192.0.2.1', internal: false, family: 'IPv4' }],
  }));
  t.mock.method(dgram, 'createSocket', () => socket);
  const abort = new AbortController();
  const result = discover(abort.signal);
  await Promise.resolve();
  assert.deepEqual(socket.addMembership.mock.calls[0].arguments, ['239.255.251.2', '192.0.2.1']);
  assert.deepEqual(socket.send.mock.calls[0].arguments.slice(1, 3), [49151, '239.255.251.1']);
  for (const [macAddr, ipAddr] of [
    ['020000000001', '192.0.2.4'],
    ['020000000001', '192.0.2.4'],
    ['020000000002', '192.0.2.5'],
    ['020000000003', '192.0.2.5'],
  ]) {
    const reply = {
      macAddr,
      ipAddr,
      prodFamily: MK3,
      prodName: 'PixLite E16-S Mk3',
      hasWebIf: true,
    };
    const packet = Buffer.concat([
      Buffer.from('DiscProt'),
      Buffer.from('21020101', 'hex'),
      Buffer.from(JSON.stringify(reply)),
    ]);
    socket.emit('message', packet, { address: ipAddr });
  }
  abort.abort();
  assert.deepEqual(await result, [
    { mac: '020000000001', ip: '192.0.2.4', name: 'PixLite E16-S Mk3' },
  ]);
  assert.equal(socket.close.mock.callCount(), 1);
});
