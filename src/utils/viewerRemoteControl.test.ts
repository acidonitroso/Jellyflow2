import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getVideoSeekStepSec,
  resolveHorizontalArrowAction,
  resolveMediaRemoteKeyAction,
} from './viewerRemoteControl';

test('getVideoSeekStepSec uses 5s for short clips and 10s for videos over 60s', () => {
  assert.equal(getVideoSeekStepSec(0), 5);
  assert.equal(getVideoSeekStepSec(12), 5);
  assert.equal(getVideoSeekStepSec(60), 5);
  assert.equal(getVideoSeekStepSec(61), 10);
  assert.equal(getVideoSeekStepSec(300), 10);
});

test('stage ArrowRight and ArrowLeft switch items on photos', () => {
  assert.deepEqual(
    resolveHorizontalArrowAction({
      direction: 'right',
      isVideo: false,
      durationSec: 0,
      focusZone: 'stage',
      isRemoteSeekArmed: false,
    }),
    { type: 'navigate', direction: 'next' }
  );

  assert.deepEqual(
    resolveHorizontalArrowAction({
      direction: 'left',
      isVideo: false,
      durationSec: 0,
      focusZone: 'stage',
      isRemoteSeekArmed: false,
    }),
    { type: 'navigate', direction: 'prev' }
  );
});

test('stage ArrowRight and ArrowLeft seek forward/backward on videos without pausing or changing item', () => {
  assert.deepEqual(
    resolveHorizontalArrowAction({
      direction: 'right',
      isVideo: true,
      durationSec: 25,
      focusZone: 'stage',
      isRemoteSeekArmed: false,
    }),
    { type: 'seek', deltaSec: 5, pauseVideo: false }
  );

  assert.deepEqual(
    resolveHorizontalArrowAction({
      direction: 'left',
      isVideo: true,
      durationSec: 180,
      focusZone: 'stage',
      isRemoteSeekArmed: false,
    }),
    { type: 'seek', deltaSec: -10, pauseVideo: false }
  );
});

test('side arrow focus toggles cleanly between prev and next side arrows', () => {
  assert.deepEqual(
    resolveHorizontalArrowAction({
      direction: 'left',
      isVideo: true,
      durationSec: 90,
      focusZone: 'side-next',
      isRemoteSeekArmed: false,
    }),
    { type: 'focus-side', side: 'prev' }
  );

  assert.deepEqual(
    resolveHorizontalArrowAction({
      direction: 'right',
      isVideo: true,
      durationSec: 90,
      focusZone: 'side-prev',
      isRemoteSeekArmed: false,
    }),
    { type: 'focus-side', side: 'next' }
  );

  assert.deepEqual(
    resolveHorizontalArrowAction({
      direction: 'right',
      isVideo: true,
      durationSec: 90,
      focusZone: 'side-next',
      isRemoteSeekArmed: false,
    }),
    { type: 'noop' }
  );
});

test('scrubber focus requires OK arming before seeking', () => {
  assert.deepEqual(
    resolveHorizontalArrowAction({
      direction: 'right',
      isVideo: true,
      durationSec: 90,
      focusZone: 'scrubber',
      isRemoteSeekArmed: false,
    }),
    { type: 'hint', message: 'Premi OK per spostarti nel video' }
  );

  assert.deepEqual(
    resolveHorizontalArrowAction({
      direction: 'right',
      isVideo: true,
      durationSec: 90,
      focusZone: 'scrubber',
      isRemoteSeekArmed: true,
    }),
    { type: 'seek', deltaSec: 10, pauseVideo: true }
  );
});

test('hardware fastForward/rewind seek videos and switch photos while track next/prev always navigate', () => {
  assert.deepEqual(resolveMediaRemoteKeyAction('fastForward', true, 120), {
    type: 'seek',
    deltaSec: 10,
    pauseVideo: false,
  });
  assert.deepEqual(resolveMediaRemoteKeyAction('rewind', true, 30), {
    type: 'seek',
    deltaSec: -5,
    pauseVideo: false,
  });
  assert.deepEqual(resolveMediaRemoteKeyAction('fastForward', false, 0), {
    type: 'navigate',
    direction: 'next',
  });
  assert.deepEqual(resolveMediaRemoteKeyAction('next', true, 120), {
    type: 'navigate',
    direction: 'next',
  });
  assert.deepEqual(resolveMediaRemoteKeyAction('prev', true, 120), {
    type: 'navigate',
    direction: 'prev',
  });
});
