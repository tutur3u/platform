import { expect, test } from 'bun:test';
import {
  type AppChoices,
  type ChoicesState,
  USUAL_LOCAL,
} from '../../src/shared/choices/calls';
import { useAppChoices } from '../src/ui/app/choices/choices-api';
import { drawn, pretendApp } from './pretend-app';

const { answer, settle } = pretendApp('choices.set');
const SAVED: AppChoices = { 'tasks.drafts': 'no', 'tasks.volume': 'soft' };
const open = (known: AppChoices | null) => {
  const state: ChoicesState = { signedIn: true, known, here: USUAL_LOCAL };
  return drawn(['app-choices', 'state'], state, () => useAppChoices('tasks'));
};

test('a choice counts as unsaved until the account has taken it', async () => {
  const look = open(SAVED);
  look().choose('tasks.drafts', 'yes');
  await settle();
  expect(look().valueOf('tasks.drafts')).toBe('yes');
  expect(look().isSaving('tasks.drafts')).toBe(true);
  expect(look().isSaving('tasks.volume')).toBe(false);

  await answer(0, { ok: true, value: { ...SAVED, 'tasks.drafts': 'yes' } });
  expect(look().valueOf('tasks.drafts')).toBe('yes');
  expect(look().isSaving('tasks.drafts')).toBe(false);
});

test('a choice that could not be saved goes back, also without internet', async () => {
  const look = open(SAVED);
  look().choose('tasks.volume', 'bold');
  await settle();
  await answer(0, { ok: false, why: 'failed' });
  expect(look().valueOf('tasks.volume')).toBe('soft');
  expect(look().isSaving('tasks.volume')).toBe(false);
});

test('one that was not known before is not known again', async () => {
  const look = open(SAVED);
  look().choose('tasks.sounds', 'yes');
  await settle();
  expect(look().valueOf('tasks.sounds')).toBe('yes');
  await answer(0, { ok: false, why: 'failed' });
  expect(look().valueOf('tasks.sounds')).toBeUndefined();
});
