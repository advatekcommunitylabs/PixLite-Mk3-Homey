import test from 'node:test';
import assert from 'node:assert/strict';
import { readings } from '../lib/readings';
import { controls, whiteState, colourCommand } from '../lib/white';

const solid = (color: number[], colorRes = '16Bit') => ({
  mode: 'playback',
  params: { op: 'Color', color, colorRes },
});
const playing = {
  mode: 'playback',
  params: { op: 'File', file: 'Garden.pl' },
  state: { op: 'Color', color: [1, 2, 3, 4, 5] },
};
const render = (v: object, type = 'RGBWX', order = 'w_warm', from: object = playing) =>
  colourCommand(v, from, type, order, {}, 900)?.params.color as number[];

test('white controls follow configuration and never infer a second white', () => {
  for (const type of ['RGB', 'RGBCCT', 'unknown']) assert.deepEqual(controls(type, 'x_warm'), []);
  assert.deepEqual(controls('RGBW', 'x_warm'), ['white_level']);
  assert.deepEqual(controls('RGBWX', 'independent'), ['white_level']);
  assert.deepEqual(controls('RGBWX', 'invalid'), ['white_level']);
  assert.deepEqual(whiteState(playing, 'RGB', 'w_warm'), {});
  assert.deepEqual(whiteState(playing, 'RGBW', 'w_warm'), { white_level: 0 });
  assert.throws(() => render({ white_level: 100 }, 'RGB'));
  assert.throws(() => render({ light_temperature: 1 }, 'RGBW'));
  assert.throws(() => render({ light_mode: 'temperature' }, 'RGBWX', 'independent'));
});
test('RGBW updates only W, independent RGBWX preserves X at both resolutions', () => {
  assert.deepEqual(
    render({ white_level: 100 }, 'RGBW', 'independent', solid([12, 21, 8, 17])),
    [12, 21, 8, 65535],
  );
  assert.deepEqual(
    render({ white_level: 0 }, 'RGBWX', 'independent', solid([1, 2, 3, 255, 33], '8Bit')),
    [257, 514, 771, 0, 8481],
  );
  assert.deepEqual(
    render({ white_level: 50 }, 'RGBWX', 'independent', solid([1, 2, 3, 4, 5])),
    [1, 2, 3, 32768, 5],
  );
  assert.deepEqual(render({ white_level: 25 }, 'RGBW'), [0, 0, 0, 16384]);
  assert.equal(render({ white_level: 0 }, 'RGBW'), undefined);
});
for (const order of ['w_warm', 'x_warm']) {
  test(order + ' holds the white level across warm, cool and mixed whites', () => {
    for (const pct of [0, 1, 37, 50, 100])
      for (const t of [0, 0.25, 0.5, 0.77, 1]) {
        const c = render({ white_level: pct, light_temperature: t }, 'RGBWX', order);
        assert.deepEqual(c.slice(0, 3), [0, 0, 0]);
        assert.equal(c[3] + c[4], Math.round((65535 * pct) / 100));
        assert.equal(c[order === 'w_warm' ? 3 : 4], Math.round((c[3] + c[4]) * t));
        const back = whiteState(solid(c), 'RGBWX', order);
        assert.equal(back.white_level, pct);
        if (pct) assert(Math.abs(Number(back.light_temperature) - t) < 0.001);
      }
  });
}
test('warmth changes preserve white output and RGB overrides use one native fade', () => {
  const from = solid([0, 0, 0, 14000, 6000]);
  assert.deepEqual(
    render({ light_temperature: 0.25 }, 'RGBWX', 'w_warm', from),
    [0, 0, 0, 5000, 15000],
  );
  assert.deepEqual(
    render({ light_mode: 'color', light_hue: 0, light_saturation: 1 }, 'RGBWX', 'w_warm', from),
    [65535, 0, 0, 0, 0],
  );
  const cmd = colourCommand({ white_level: 50 }, from, 'RGBWX', 'w_warm', {}, 750);
  assert.equal(cmd?.req, 'modePlayback');
  assert.equal(cmd?.params.fadeMs, 750);
  assert.deepEqual(cmd?.params.color, [0, 0, 0, 22938, 9830]);
  assert.deepEqual(render({ light_temperature: 0 }), [0, 0, 0, 0, 65535]);
  assert.deepEqual(render({ white_level: 100 }), [0, 0, 0, 32768, 32767]);
  assert.equal(render({ dim: 0.4 }), undefined);
  assert.equal(
    render({ light_temperature: 1 }, 'RGBWX', 'x_warm', solid([0, 0, 0, 0, 0])),
    undefined,
  );
});
test('white settings reject invalid levels and stale temperature commands', () => {
  for (const n of [NaN, Infinity, -1, 101, '10', null])
    assert.throws(() => render({ white_level: n }));
  for (const n of [NaN, Infinity, -1, 1.1, '1'])
    assert.throws(() => render({ light_temperature: n }));
  assert.throws(() => render({ light_temperature: 0 }, 'RGB'));
});

test('neutral RGB and dedicated whites leave the selected hue intact', () => {
  for (const color of [
    [65535, 65535, 65535],
    [0, 0, 0, 24000],
    [0, 0, 0, 3000, 8000],
  ]) {
    const status = solid(color);
    const values = readings({}, {}, status, {});
    assert.equal(values.light_hue, undefined);
    assert.equal(values.light_saturation.value, 0);
  }
  const green = readings({}, {}, solid([0, 65535, 0]), {});
  assert.equal(green.light_hue.value, 1 / 3);
});
