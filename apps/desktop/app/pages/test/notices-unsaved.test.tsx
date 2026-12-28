import { expect, test } from 'bun:test';
import type { Choices, NoticesState } from '../../src/shared/notices/calls';
import { useNotices } from '../src/ui/app/notices/notices-api';
import { drawn, pretendApp } from './pretend-app';

const { answer, settle } = pretendApp('notices.set');
const PUSH = 'push_notifications/push';
const SAVED: Choices = {
  'email_notifications/email': true,
  'workspace_activity/email': true,
  'security_alerts/email': true,
  [PUSH]: false,
};
const open = () => {
  const state: NoticesState = { signedIn: true, known: SAVED };
  return drawn(['notices', 'state'], state, useNotices);
};

test('a choice counts as unsaved until the account has taken it', async () => {
  const look = open();
  look().choose(PUSH, true);
  await settle();
  expect(look().shown?.[PUSH]).toBe(true);
  expect(look().isSaving(PUSH)).toBe(true);
  expect(look().isSaving('security_alerts/email')).toBe(false);

  await answer(0, { ok: true, value: { ...SAVED, [PUSH]: true } });
  expect(look().shown?.[PUSH]).toBe(true);
  expect(look().isSaving(PUSH)).toBe(false);
});

test('a choice that could not be saved goes back, also without internet', async () => {
  const look = open();
  look().choose(PUSH, true);
  await settle();
  await answer(0, { ok: false, why: 'failed' });
  expect(look().shown).toEqual(SAVED);
  expect(look().isSaving(PUSH)).toBe(false);
});

test('of two quick clicks only the one that was saved stays', async () => {
  const look = open();
  look().choose(PUSH, true);
  look().choose(PUSH, false);
  await settle();
  await answer(0, { ok: true, value: { ...SAVED, [PUSH]: true } });
  expect(look().shown?.[PUSH]).toBe(false);
  expect(look().isSaving(PUSH)).toBe(true);
  await answer(1, { ok: false, why: 'failed' });
  expect(look().shown?.[PUSH]).toBe(true);
});
