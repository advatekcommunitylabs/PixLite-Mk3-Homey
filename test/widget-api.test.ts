import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { en } from '../lib/i18n';

const api = require('../widgets/lighting/api.js');
function fixture() {
  const actions: unknown[][] = [];
  const devices = ['first', 'second'].map((id) => ({
    getId: () => id,
    widgetState: () => ({ id, online: true }),
    async widgetControl(action: string, value: unknown) { actions.push([id, action, value]); },
  }));
  const homey = { __: en, drivers: { getDriver: (id: string) => {
    assert.equal(id, 'pixlite');
    return { getDevices: () => devices };
  } } };
  return { homey, actions };
}

test('widget API reads and controls only the selected paired PixLite', async () => {
  const { homey, actions } = fixture();
  const params = { device: 'second', instance: 'widget_1' };
  assert.deepEqual(await api.state({ homey, params }), { id: 'second', online: true });
  assert.deepEqual(actions, []);
  assert.deepEqual(await api.control({ homey, params, body: { action: 'play', value: 'Night.scn' } }), { id: 'second', online: true });
  assert.deepEqual(actions, [['second', 'play', 'Night.scn']]);
});

test('malformed or deleted widget selections get localized errors and make no writes', async () => {
  const { homey, actions } = fixture();
  for (const params of [undefined, {}, { instance: '../x', device: 'first' }, { instance: 2, device: 'first' }]) {
    await assert.rejects(api.state({ homey, params }), { message: en('errors.invalid_widget_instance') });
  }
  for (const device of [undefined, 'deleted', '192.0.2.1', {}]) {
    await assert.rejects(api.control({ homey, params: { instance: 'widget_1', device }, body: { action: 'power', value: true } }), { message: en('errors.select_a_paired_pixlite_in_widget_settings') });
  }
  for (const body of [undefined, null, [], {}, { action: 1 }]) {
    await assert.rejects(api.control({ homey, params: { instance: 'widget_1', device: 'first' }, body }), { message: en('errors.choose_an_available_show_or_control') });
  }
  assert.deepEqual(actions, []);
});

test('widget polling is single-flight and a stale read cannot overwrite a control result', async () => {
  let complete!: (data: object) => void;
  let calls = 0, renders = 0, retries = 0;
  const context = createContext({ document: { hidden: false }, mock: { api: async () => {
    calls++;
    return new Promise<object>((resolve) => { complete = resolve; });
  } }, painted: () => renders++, scheduled: () => retries++ });
  runInContext(readFileSync('widgets/lighting/public/widget.js', 'utf8'), context);
  runInContext("H = mock; route = 'device/widget'; render = painted; later = scheduled;", context);
  const first = runInContext('refresh()', context);
  await runInContext('refresh()', context);
  assert.equal(calls, 1);
  runInContext('revision++; state = { current: true };', context);
  complete({ current: false });
  await first;
  assert.equal(runInContext('state.current', context), true);
  assert.equal(renders, 0);
  assert.equal(retries, 1);
  const next = runInContext('refresh()', context);
  complete({ current: false });
  await next;
  assert.equal(calls, 2);
  assert.equal(renders, 1);
  assert.equal(runInContext('state.current', context), false);
  runInContext('document.hidden = true;', context);
  await runInContext('refresh()', context);
  assert.equal(calls, 2);
});

test('widget translation descriptor isolates mixed-direction filename substitution', () => {
  const context = createContext({ mock: { __: en } });
  runInContext(readFileSync('widgets/lighting/public/widget.js', 'utf8'), context);
  runInContext('H = mock;', context);
  const value = runInContext("present({key: 'state.missing_scene', tokens: {file: 'Night.scn'}}, '')", context);
  assert.equal(value, 'Missing scene (\u2068Night.scn\u2069)');
});
