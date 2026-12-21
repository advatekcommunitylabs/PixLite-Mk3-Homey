import test from 'node:test';
import assert from 'node:assert/strict';
import { WidgetHealth } from '../lib/widget-health';

test('ignore old counters, resets, missing samples and reconnects', () => {
  const health = new WidgetHealth();
  const counts = (value: number | null) => ({ frame_overruns: { value } });
  const issues = () => health.summary({ show_health: 'Normal' }, 5000).issues;
  health.sample({}, counts(4148), 0);
  assert.deepEqual(issues(), []);
  health.sample(counts(4148), counts(4149), 1000);
  assert.deepEqual(issues(), ['Pixels · Overruns']);
  health.sample(counts(4149), counts(0), 2000);
  assert.deepEqual(issues(), []);
  health.sample(counts(0), counts(null), 3000);
  health.sample(counts(null), counts(30), 4000);
  assert.deepEqual(issues(), []);
  health.sample(counts(30), counts(35), 4600);
  health.sample({}, counts(36), 4800);
  assert.deepEqual(issues(), []);
});

test('only new issues are highlighted and individual DMX outputs clear independently', () => {
  const health = new WidgetHealth();
  const counts = (a: number, b: number) => ({
    frame_drops: { value: a },
    'frame_overruns.2': { value: b },
  });
  health.sample(counts(0, 3), counts(1, 4), 1000);
  health.sample(counts(1, 4), counts(1, 5), 3000);
  assert.deepEqual(
    health.summary({ show_health: 'Error', 'port_fuse.pixel3': 'Overcurrent trip' }, 4000).issues,
    ['Fuse tripped on output 3', 'Pixels · Dropped frames', 'DMX 2 · Overruns'],
  );
  assert.deepEqual(health.summary({}, 61000).issues, ['DMX 2 · Overruns']);
  assert.deepEqual(health.summary({}, 63000).issues, []);
  health.sample(counts(1, 5), counts(1, 6), 64000);
  health.sample(counts(1, 6), { frame_drops: { value: 1 } }, 65000);
  assert.deepEqual(health.summary({}, 65000).issues, []);
});

test('testing, blanking and missing data do not raise faults', () => {
  const summary = (show_health: string | null, show_mode = 'Scene') =>
    new WidgetHealth().summary({ show_health, show_mode }, 0);
  assert.equal(summary('Testing').label, 'Testing');
  assert.equal(summary('Normal', 'Blank').label, 'Blanked');
  assert.equal(summary(null).label, 'Connected');
  assert.equal(summary('Normal').label, 'Normal');
  assert(summary('Error').fault);
  assert.deepEqual(summary('Missing scene (Night.scn)').issues, ['Missing scene (Night.scn)']);
});
