import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import type { App } from 'electron';
import { updateActivity } from '../src/main/update-activity.ts';

test('only activity in the app delays a restart, including input during a save', () => {
  let now = 0;
  const app = new EventEmitter();
  const clock = updateActivity(() => now);
  clock.watch(app as App);
  const outside = new EventEmitter();
  const views = [new EventEmitter(), new EventEmitter()];
  for (const page of views) app.emit('web-contents-created', {}, page);
  for (now = 0; now < 60000; now += 100) {
    outside.emit('before-input-event');
    assert.equal(clock.quietFor(60), false);
  }
  assert.equal(clock.quietFor(60), true);
  app.emit('did-become-active');
  assert.equal(clock.quietFor(60), false);
  for (const view of views) {
    for (const event of ['focus', 'before-input-event', 'before-mouse-event']) {
      now += 60000;
      const saved = clock.checkpoint();
      assert.equal(clock.quietFor(60), true);
      view.emit(event);
      assert.equal(clock.quietFor(60), false);
      now += 61000;
      assert.equal(saved(), false);
    }
  }
});

test('after a press only a key may stop the restart, not the mouse', () => {
  const app = new EventEmitter();
  const clock = updateActivity(() => 0);
  clock.watch(app as App);
  const page = new EventEmitter();
  app.emit('web-contents-created', {}, page);
  const idle = clock.checkpoint();
  const pressed = clock.checkpoint(true);
  for (const type of ['mouseMove', 'mouseDown', 'mouseWheel'])
    page.emit('before-mouse-event', {}, { type });
  page.emit('focus');
  // The key that pressed the button is let go of after the press.
  page.emit('before-input-event', {}, { type: 'keyUp' });
  assert.equal(pressed(), true);
  assert.equal(idle(), false);
  page.emit('before-input-event', {}, { type: 'keyDown' });
  assert.equal(pressed(), false);
});
