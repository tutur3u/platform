import { MEET_WORKSPACE_ROOM_DEFAULT_KEYS } from '@tuturuuu/realtime/meet/room-defaults-schema';
import { describe, expect, it } from 'vitest';
import {
  effectiveRoomDefaults,
  PLATFORM_MEET_SETTINGS,
  PLATFORM_ROOM_DEFAULTS,
  parseWorkspaceMeetSettings,
  roomDefaultsToken,
  storedRoomDefaults,
  workspaceMeetSettingsUpdateSchema,
} from './settings';

const row = (room_defaults: unknown) => ({
  room_defaults,
  room_mira_enabled: false,
  revision: 3,
  updated_at: '2026-11-29T03:00:00.000Z',
});

describe('workspace Meet settings', () => {
  it('falls back to the platform defaults without a stored row', () => {
    expect(parseWorkspaceMeetSettings(null)).toEqual(PLATFORM_MEET_SETTINGS);
    expect(roomDefaultsToken(PLATFORM_MEET_SETTINGS)).toBeUndefined();
  });

  it('keeps valid presets and drops stale ones one by one', () => {
    const settings = parseWorkspaceMeetSettings(
      row({
        skipLobby: true,
        maxParticipants: 500,
        participantNavigation: false,
        navigationAutoAccept: false,
        micsLocked: 'x',
      })
    );
    expect(settings).toEqual({
      roomDefaults: { skipLobby: true, navigationAutoAccept: false },
      roomMiraEnabled: false,
      revision: 3,
      updatedAt: '2026-11-29T03:00:00.000Z',
    });
    expect(roomDefaultsToken(settings)).toEqual({
      revision: '3',
      settings: { skipLobby: true, navigationAutoAccept: false },
    });
    expect(parseWorkspaceMeetSettings(row('broken')).roomDefaults).toEqual({});
  });

  it('names a platform default for every preset except room size and language', () => {
    expect(Object.keys(PLATFORM_ROOM_DEFAULTS).sort()).toEqual(
      MEET_WORKSPACE_ROOM_DEFAULT_KEYS.filter(
        (key) => key !== 'maxParticipants' && key !== 'assistantLanguage'
      ).sort()
    );
  });

  it('stores only presets that differ from the platform', () => {
    const effective = effectiveRoomDefaults({ skipLobby: true });
    expect(effective.saveChat).toBe(true);
    expect(
      storedRoomDefaults({
        ...effective,
        saveChat: true,
        micsLocked: true,
        maxParticipants: 25,
      })
    ).toEqual({ skipLobby: true, micsLocked: true, maxParticipants: 25 });
    expect(storedRoomDefaults(effectiveRoomDefaults({}))).toEqual({});
  });

  it('keeps a default room language and sends it beside the token settings', () => {
    const settings = parseWorkspaceMeetSettings(
      row({ skipLobby: true, assistantLanguage: 'vi-VN' })
    );
    expect(settings.roomDefaults.assistantLanguage).toBe('vi-VN');
    expect(roomDefaultsToken(settings)).toEqual({
      revision: '3',
      assistantLanguage: 'vi-VN',
      settings: { skipLobby: true },
    });
    expect(
      parseWorkspaceMeetSettings(row({ assistantLanguage: 'xx' })).roomDefaults
    ).toEqual({});
    expect(
      storedRoomDefaults(effectiveRoomDefaults({ assistantLanguage: 'en-US' }))
    ).toEqual({ assistantLanguage: 'en-US' });
    expect(
      storedRoomDefaults({
        ...effectiveRoomDefaults({ assistantLanguage: 'en-US' }),
        assistantLanguage: undefined,
      })
    ).toEqual({});
  });

  it('accepts only known presets in an update', () => {
    expect(
      workspaceMeetSettingsUpdateSchema.safeParse({
        roomDefaults: { skipLobby: true },
        roomMiraEnabled: true,
      }).success
    ).toBe(true);
    for (const body of [
      { roomDefaults: { admissionClosed: true }, roomMiraEnabled: true },
      { roomDefaults: {}, roomMiraEnabled: true, revision: 9 },
      { roomDefaults: { maxParticipants: 0 }, roomMiraEnabled: true },
      { roomDefaults: {} },
    ])
      expect(workspaceMeetSettingsUpdateSchema.safeParse(body).success).toBe(
        false
      );
  });
});
