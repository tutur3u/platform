import { expect, it } from 'vitest';
import {
  meetingSettingValues,
  workspaceSettingValues,
  workspaceUpdate,
} from './setting-values';

const saved = (
  roomDefaults: Parameters<typeof workspaceSettingValues>[0]['roomDefaults']
) => ({ roomDefaults, roomMiraEnabled: true, revision: 1, updatedAt: null });

it('shows the value in effect for what a meeting never chose', () => {
  const values = meetingSettingValues({ shareNotes: false }, 40);
  expect(values).toMatchObject({
    advancedTools: 'hosts',
    saveChat: true,
    navigationAutoAccept: true,
    personalActivities: true,
    transport: 'media',
    joinQrPlacement: 'bottom-right',
    maxParticipants: 40,
  });
  expect(
    meetingSettingValues({ shareNotes: true, saveChat: undefined }).saveChat
  ).toBe(true);
});

it('changes one default and keeps every other stored one', () => {
  expect(
    workspaceUpdate(saved({ skipLobby: true, maxParticipants: 20 }), {
      micsLocked: true,
    })
  ).toEqual({
    roomDefaults: { skipLobby: true, maxParticipants: 20, micsLocked: true },
    roomMiraEnabled: true,
  });
});

it('follows the platform again when a default is cleared or set back', () => {
  const stored = saved({ maxParticipants: 20, saveChat: false });
  expect(
    workspaceUpdate(stored, { maxParticipants: undefined, saveChat: true })
      .roomDefaults
  ).toEqual({});
});

it('never stores a setting that only a meeting has', () => {
  expect(
    workspaceUpdate(saved({}), { transport: 'presence', micsLocked: true })
      .roomDefaults
  ).toEqual({ micsLocked: true });
});

it('changes room Mira beside the defaults', () => {
  expect(
    workspaceUpdate(saved({ skipLobby: true }), { roomMiraEnabled: false })
  ).toEqual({ roomDefaults: { skipLobby: true }, roomMiraEnabled: false });
});
