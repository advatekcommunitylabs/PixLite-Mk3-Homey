import assert from 'node:assert/strict';
import { once } from 'node:events';
import test, { TestContext } from 'node:test';
import WebSocket, { WebSocketServer } from 'ws';
import { AccessError, SecureSession, SessionLost } from '../lib/transport';

const target = {
  ip: '192.0.2.1',
  mac: '020000000001',
  user: 'oper' as const,
  https: true,
  auth: '',
};
const request = { req: 'statusRead', id: 1, params: { path: [''] } };

// Loopback tests exercise the message protocol without connecting to a controller.
async function fixture(t: TestContext, receive: (ws: WebSocket, id: number) => void) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const session = new SecureSession(async () => new WebSocket('ws://127.0.0.1:' + address.port));
  t.after(() => {
    session.close();
    for (const ws of server.clients) ws.terminate();
    server.close();
  });
  server.on('connection', (ws) =>
    ws.on('message', (data) => receive(ws, JSON.parse(data.toString()).id)),
  );
  await session.open(target);
  return session;
}

test('reuse a connection and ignore notifications and unrelated replies', async (t) => {
  const session = await fixture(t, (ws, id) => {
    ws.send(JSON.stringify({ notify: 'statusChange', id }));
    ws.send(JSON.stringify({ resp: 'statusRead', id: id + 10 }));
    ws.send(JSON.stringify({ resp: 'statusRead', id }));
  });
  for (const id of [1, 2]) {
    const pending = session.request({ ...request, id });
    await assert.rejects(session.request(request), /unavailable/);
    assert.deepEqual(await pending, { resp: 'statusRead', id });
  }
  session.close();
  await assert.rejects(session.open(target), /unavailable/);
});

test('statistics notifications never complete a pending command or survive reconnect', async (t) => {
  const session = await fixture(t, (ws, id) => {
    if (id === 2) return ws.terminate();
    ws.send(
      JSON.stringify({
        notify: 'statisticSub',
        id,
        params: { statistic: { dev: { bankVolt: [12000] } } },
      }),
    );
    ws.send(JSON.stringify({ resp: 'statusRead', id }));
  });
  assert.deepEqual(await session.request(request), {
    resp: 'statusRead',
    id: 1,
  });
  assert.deepEqual(session.statistics?.data.dev, { bankVolt: [12000] });
  await assert.rejects(session.request({ ...request, id: 2 }), SessionLost);
  await session.open(target);
  assert.equal(session.statistics, undefined);
});

test('configuration changes invalidate the pixel format without increasing idle polling', async (t) => {
  const session = await fixture(t, (ws, id) => {
    if (id === 2) ws.send(JSON.stringify({ notify: 'configChange', params: { saved: false } }));
    ws.send(JSON.stringify({ resp: 'configRead', id }));
  });
  assert.equal(session.configChanged, true);
  for (const id of [1, 2, 3]) {
    await session.request({ req: 'configRead', params: {}, id });
    assert.equal(session.configChanged, id === 2);
  }
});

test('file updates during a listing survive until the next listing', async (t) => {
  const session = await fixture(t, (ws, id) => {
    if (id === 1) ws.send(JSON.stringify({ notify: 'fileChange', id }));
    ws.send(JSON.stringify({ resp: 'fileList', id }));
  });
  for (const id of [1, 2]) {
    await session.request({ req: 'fileList', params: {}, id });
    assert.equal(session.filesChanged, id === 1);
  }
});

test('a lost command is never replayed when reconnecting', async (t) => {
  const ids: number[] = [];
  const session = await fixture(t, (ws, id) => {
    ids.push(id);
    if (id === 1) ws.terminate();
    else ws.send(JSON.stringify({ resp: 'statusRead', id }));
  });
  await session.request({ req: 'fileList', id: 0, params: {} });
  assert.equal(session.filesChanged, false);
  await assert.rejects(session.request({ req: 'modeLive', id: 1, params: {} }), /closed/);
  await assert.rejects(session.request(request), /unavailable/);
  await session.open(target);
  assert.equal(session.filesChanged, true);
  await session.request({ ...request, id: 2 });
  assert.deepEqual(ids, [0, 1, 2]);
});

test('invalid operator credentials are reported as an access error', async (t) => {
  const session = await fixture(t, (ws) => ws.close(4001));
  await assert.rejects(session.request(request), AccessError);
});

test('yield the connection slot when PixLite signals too many clients', async (t) => {
  const session = await fixture(t, (ws) =>
    ws.send(JSON.stringify({ notify: 'disconnect', params: { reason: { code: 0 } } })),
  );
  await assert.rejects(
    session.request(request),
    (e) => e instanceof Error && !(e instanceof SessionLost) && /closed/.test(e.message),
  );
  await assert.rejects(session.open(target), /unavailable/);
});

test('reject malformed replies and refuse insecure session settings', async (t) => {
  const session = await fixture(t, (ws) => ws.send('invalid'));
  await assert.rejects(session.request(request), /Invalid PixLite message/);
  await assert.rejects(session.open({ ...target, https: false }), /unavailable/);
  await assert.rejects(session.open({ ...target, auth: 'bad' }), /Invalid connection/);
});

test('recognise a matching permission error when the controller omits its ID', async (t) => {
  const session = await fixture(t, (ws) =>
    ws.send(JSON.stringify({ resp: 'identify', err: { code: 10 } })),
  );
  await assert.rejects(
    session.request({ req: 'identify', id: 1, params: { duration: 10 } }),
    AccessError,
  );
});
