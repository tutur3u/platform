import { describe, expect, it } from 'vitest';
import { getMeetRealtimeScopesForRole } from './permissions';
import { meetRealtimeTokenPayloadSchema } from './primitives';
import {
  admitOrHold,
  applyMeetRoomCommand,
  createMeetRoomSnapshot,
} from './room';
import {
  MEET_WORKSPACE_ROOM_DEFAULT_KEYS,
  meetRoomDefaultsTokenSchema,
  meetWorkspaceRoomDefaultsSchema,
} from './room-defaults-schema';
import { meetRoomSettingsPatchSchema } from './room-options';
import { applyWorkspaceRoomDefaults } from './room-workspace-defaults';

const now = '2026-11-29T03:00:00.000Z';
const hostToken = (
  roomDefaults?: { revision: string; settings: Record<string, unknown> },
  limits: Record<string, unknown> = { maxParticipants: 50 }
) =>
  meetRealtimeTokenPayloadSchema.parse({
    role: 'host',
    admission: 'open',
    userId: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
    displayName: 'Host',
    roomId: 'ws:meeting',
    meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
    wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
    exp: 2_000_000_000,
    limits,
    scopes: getMeetRealtimeScopesForRole('host'),
    ...(roomDefaults ? { roomDefaults } : {}),
  });
const apply = (
  state: ReturnType<typeof createMeetRoomSnapshot>,
  token: ReturnType<typeof hostToken>,
  notesEligible = true
) => applyWorkspaceRoomDefaults(state, token, notesEligible, now);

describe('workspace room defaults schema', () => {
  it('requires a decimal revision in the realtime token', () => {
    for (const revision of ['', 'r1', '-1', '1.0', '1e2', ' 1 ', '0x10']) {
      expect(
        meetRoomDefaultsTokenSchema.safeParse({ revision, settings: {} })
          .success
      ).toBe(false);
    }
  });

  it('only holds fields the host room settings already accept', () => {
    const roomKeys = Object.keys(meetRoomSettingsPatchSchema.shape);
    for (const key of MEET_WORKSPACE_ROOM_DEFAULT_KEYS)
      expect(roomKeys).toContain(key);
    for (const perMeeting of [
      { mediaOverrides: {} },
      { admissionClosed: true },
      { eventMode: true },
      { participantNavigation: true },
    ])
      expect(
        meetWorkspaceRoomDefaultsSchema.safeParse(perMeeting).success
      ).toBe(false);
    expect(
      meetWorkspaceRoomDefaultsSchema.safeParse({ maxParticipants: 101 })
        .success
    ).toBe(false);
  });
});

describe('room settings resolution', () => {
  it('compares large revisions without rounding and recognizes equal numeric revisions', () => {
    const state = apply(
      createMeetRoomSnapshot(),
      hostToken({
        revision: '9007199254740992',
        settings: { micsLocked: false },
      })
    ).state;
    const next = apply(
      state,
      hostToken({
        revision: '9007199254740993',
        settings: { micsLocked: true },
      })
    ).state;
    expect(next.settings?.micsLocked).toBe(true);
    for (const revision of ['9007199254740992', '09007199254740993']) {
      const result = apply(
        next,
        hostToken({ revision, settings: { micsLocked: false } })
      );
      expect(result.state).toBe(next);
      expect(result.broadcast).toEqual([]);
    }
  });

  it('keeps the platform default when the workspace sets nothing', () => {
    const state = createMeetRoomSnapshot();
    const result = apply(state, hostToken());
    expect(result.state).toBe(state);
    expect(result.broadcast).toEqual([]);
  });

  it('applies workspace defaults to a new room and announces them', () => {
    const result = apply(
      createMeetRoomSnapshot(),
      hostToken({
        revision: '1',
        settings: {
          skipLobby: true,
          micsLocked: true,
          navigationAutoAccept: false,
          shareNotes: true,
        },
      })
    );
    expect(result.state.settings).toEqual({
      shareNotes: true,
      skipLobby: true,
      micsLocked: true,
      navigationAutoAccept: false,
    });
    expect(result.state.settingsDefaults).toEqual({
      revision: '1',
      keys: ['skipLobby', 'micsLocked', 'navigationAutoAccept', 'shareNotes'],
    });
    expect(result.broadcast).toContainEqual(
      expect.objectContaining({ type: 'room.settings' })
    );
    // The same revision is applied once.
    expect(
      apply(
        result.state,
        hostToken({ revision: '1', settings: { skipLobby: false } })
      ).state
    ).toBe(result.state);
  });

  it('lets a meeting override win over a later workspace default', () => {
    const first = apply(
      createMeetRoomSnapshot(),
      hostToken({
        revision: '1',
        settings: { skipLobby: true, micsLocked: true },
      })
    ).state;
    const host = hostToken();
    const joined = admitOrHold(first, host, now).state;
    const overridden = applyMeetRoomCommand(joined, {
      message: {
        type: 'room.settings.update',
        settings: { micsLocked: false },
      },
      token: host,
      now,
      notesEligible: true,
    }).state;
    expect(overridden.settingsOverrides).toEqual(['micsLocked']);
    const next = apply(
      overridden,
      hostToken({
        revision: '2',
        settings: { skipLobby: false, micsLocked: true },
      })
    ).state;
    expect(next.settings).toMatchObject({
      skipLobby: false,
      micsLocked: false,
    });
  });

  it('returns a removed workspace default to the platform default', () => {
    const first = apply(
      createMeetRoomSnapshot(),
      hostToken({
        revision: '1',
        settings: { saveChat: true, shareNotes: true },
      })
    ).state;
    const next = apply(first, hostToken({ revision: '2', settings: {} })).state;
    expect(next.settings).toEqual({ shareNotes: false });
    expect(next.settingsDefaults).toEqual({ revision: '2', keys: [] });
  });

  it('treats presets a room held before defaults existed as chosen', () => {
    const legacy = {
      ...createMeetRoomSnapshot(),
      settingsOverrides: undefined,
      settings: { shareNotes: false, skipLobby: false },
    };
    const next = apply(
      legacy,
      hostToken({
        revision: '1',
        settings: {
          skipLobby: true,
          shareNotes: true,
          shareNotesAfterMeeting: true,
          saveChat: true,
        },
      })
    ).state;
    expect(next.settings).toEqual({
      shareNotes: false,
      skipLobby: false,
      saveChat: true,
    });
    expect(next.settingsOverrides).toEqual(
      expect.arrayContaining(['shareNotes', 'shareNotesAfterMeeting'])
    );
  });

  it('keeps plan and Meet AI limits on workspace defaults', () => {
    const settings = {
      maxParticipants: 80,
      viewersByDefault: true,
      shareNotes: true,
      shareNotesAfterMeeting: true,
    };
    const limited = apply(
      createMeetRoomSnapshot(),
      hostToken({ revision: '1', settings }, { maxParticipants: 20 }),
      false
    ).state;
    expect(limited.settings).toEqual({
      shareNotes: false,
      maxParticipants: 20,
    });
    const noCapacity = apply(
      createMeetRoomSnapshot(),
      hostToken({ revision: '1', settings: { maxParticipants: 10 } }, {})
    ).state;
    expect(noCapacity.settings).toEqual({ shareNotes: false });
  });

  it('adds a capacity preset once a token with plan limits connects', () => {
    const defaults = {
      revision: '1',
      settings: { maxParticipants: 30, saveChat: true },
    };
    const service = apply(
      createMeetRoomSnapshot(),
      hostToken(defaults, {})
    ).state;
    expect(service.settings).toEqual({ shareNotes: false, saveChat: true });
    const joined = apply(service, hostToken(defaults)).state;
    expect(joined.settings).toMatchObject({ maxParticipants: 30 });
    expect(joined.settingsDefaults?.keys).toEqual([
      'saveChat',
      'maxParticipants',
    ]);
    expect(apply(joined, hostToken(defaults)).state).toBe(joined);
  });

  it('does not change an ended room', () => {
    const ended = { ...createMeetRoomSnapshot(), ended: true };
    expect(
      apply(ended, hostToken({ revision: '1', settings: { saveChat: true } }))
        .state
    ).toBe(ended);
  });
});
