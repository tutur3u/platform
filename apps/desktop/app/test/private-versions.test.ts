import assert from 'node:assert/strict';
import test from 'node:test';
import { inChat } from '../src/main/val/in-chat.ts';
import { AI_KEYS_HERE } from '../src/main/key-window/key-apps.ts';
import { HOME_FOR_ALL, LABS_HERE, labsIn } from '../src/shared/labs.ts';
import {
  type Channel,
  CHANNEL,
  isPrivate,
} from '../src/shared/news/entries.ts';
import { LUMEN_WORKS } from '../src/shared/works-alone.ts';

const PUBLIC = ['stable', 'nightly', 'sandbox', ''] as Channel[];

test('only Canary and Dev are private, and an unknown name is not', () => {
  for (const channel of PUBLIC)
    assert.equal(isPrivate(channel), false, channel);
  assert.ok(isPrivate('canary') && isPrivate('dev'));
  assert.equal(HOME_FOR_ALL, isPrivate(CHANNEL));
  assert.deepEqual(LABS_HERE, labsIn(CHANNEL));
});

test('Home is an experiment only where it is not there for everybody', () => {
  for (const channel of PUBLIC)
    assert.deepEqual(labsIn(channel), ['search', 'home'], channel);
  assert.deepEqual(labsIn('canary'), ['search']);
  assert.deepEqual(labsIn('dev'), ['search', 'stage']);
});

test('Canary has no AI keys, no background work and no RMIT Val in Chat', () => {
  assert.equal(LUMEN_WORKS, CHANNEL === 'dev');
  assert.deepEqual(inChat('val', 'canary'), {});
  if (CHANNEL === 'canary') assert.equal(AI_KEYS_HERE, false);
});
