import { expect, it } from 'vitest';
import {
  INITIAL_CALL_STATE,
  localMediaLockExemptions,
  localMediaLocks,
} from './call-state';

const SELF = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';

it('leaves locked media usable for the host, a co-host and a room admin', () => {
  const settings = {
    shareNotes: false,
    micsLocked: true,
    camerasLocked: true,
    screensLocked: true,
  };
  const base = { ...INITIAL_CALL_STATE, selfUserId: SELF, settings };
  const all = { audio: true, video: true, screen: true };
  const none = { audio: false, video: false, screen: false };
  for (const state of [
    { ...base, role: 'host' as const, classRole: 'host' as const },
    { ...base, role: 'speaker' as const, canManageParticipants: true },
    { ...base, role: 'speaker' as const, classRole: 'cohost' as const },
  ]) {
    expect(localMediaLocks(state)).toEqual(none);
    expect(localMediaLockExemptions(state)).toEqual(all);
  }
  const participant = { ...base, role: 'speaker' as const };
  expect(localMediaLocks(participant)).toEqual(all);
  expect(localMediaLockExemptions(participant)).toEqual(none);
  const unlocked = { ...participant, settings: { shareNotes: false } };
  expect(localMediaLocks(unlocked)).toEqual(none);
});
