import test from 'node:test';
import assert from 'node:assert/strict';
import { SceneWheel } from '../lib/scene-wheel';
import { setTimeout as wait } from 'node:timers/promises';

test('a stop on Blue Lagoon followed by a bounce only recalls Amber Sky', async () => {
  const wheel = new SceneWheel();
  const played: string[] = [];
  const select = (file: string) =>
    wheel.select(file, async () => {
      played.push(file);
    });
  const first = select('Blue Lagoon.scn');
  await wait(600);
  const last = [select('Amber Sky.scn'), select('Blue Lagoon.scn'), select('Amber Sky.scn')];
  let echoed = false;
  first.then(() => {
    echoed = true;
  });
  await wait(350);
  assert.equal(echoed, false);
  assert.equal(wheel.pending, true);
  assert.deepEqual(played, []);
  await Promise.all([first, ...last]);
  assert.deepEqual(played, ['Amber Sky.scn']);
  assert.equal(wheel.pending, false);
});

test('a later command, placeholder or disconnect cancels only its own wheel', async () => {
  const garden = new SceneWheel(),
    cinema = new SceneWheel();
  const stale = async () => {
    assert.fail('recalled an obsolete scene');
  };
  const one = garden.select('Glowworms.scn', stale);
  const none = garden.select('none', stale);
  const two = cinema.select('Trailers.pl', async (current) => {
    assert.equal(current(), true);
    cinema.cancel();
    assert.equal(current(), false);
  });
  await Promise.all([one, none, two]);
  assert.equal(garden.pending || cinema.pending, false);
});

test('a failed selection releases feedback', async () => {
  const wheel = new SceneWheel();
  await assert.rejects(
    wheel.select('Lost.scn', async () => {
      throw Error('Missing file');
    }),
    /Missing file/,
  );
  assert.equal(wheel.pending, false);
});

test('a stale playback failure cannot reject the next playlist selection', async () => {
  const wheel = new SceneWheel();
  let firstStarted!: () => void;
  const started = new Promise<void>((resolve) => { firstStarted = resolve; });
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const first = wheel.select('Garden.scn', async () => {
    firstStarted();
    await blocked;
    throw Error('Superseded');
  });
  await started;
  let played = false;
  const last = wheel.select('Evening.pl', async (current) => {
    played = current();
  });
  release();
  await Promise.all([first, last]);
  assert.equal(played, true);
  assert.equal(wheel.pending, false);
});
