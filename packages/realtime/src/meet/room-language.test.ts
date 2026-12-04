import { describe, expect, it } from 'vitest';
import { meetRoomTextLocale } from './assistant-language';
import { assistantRequestExtras } from './meet-proactive';
import { getMeetRealtimeScopesForRole } from './permissions';
import {
  type MeetRealtimeTokenPayload,
  meetRealtimeTokenPayloadSchema,
  meetRoomLimitsSchema,
} from './primitives';
import { createMeetPresence, createMeetRoomSnapshot } from './room';
import { meetRoomDefaultsTokenSchema } from './room-defaults-schema';
import { type RoomServiceState, roomService } from './room-service';
import { applyWorkspaceRoomDefaults } from './room-workspace-defaults';

describe('room text locale', () => {
  it('maps English and Vietnamese room languages and ignores the rest', () => {
    expect(meetRoomTextLocale('vi-VN')).toBe('vi');
    expect(meetRoomTextLocale('en-US')).toBe('en');
    expect(meetRoomTextLocale('ja-JP')).toBeUndefined();
    expect(meetRoomTextLocale('vi')).toBeUndefined();
    expect(meetRoomTextLocale(undefined)).toBeUndefined();
  });
});

describe('room chat request extras', () => {
  it('sends the room language with room Mira questions', () => {
    expect(
      assistantRequestExtras(false, { assistantLanguage: 'vi-VN' })
    ).toEqual({ roomLanguage: 'vi-VN' });
    expect(assistantRequestExtras(undefined, {})).toEqual({});
    expect(
      assistantRequestExtras(undefined, { assistantLanguage: 'klingon' })
    ).toEqual({});
  });
});

const hostToken = (roomDefaults?: Record<string, unknown>) =>
  meetRealtimeTokenPayloadSchema.parse({
    role: 'host',
    admission: 'open',
    userId: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691',
    displayName: 'Host',
    roomId: 'ws:meeting',
    meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
    wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
    exp: 2_000_000_000,
    limits: { maxParticipants: 50 },
    scopes: getMeetRealtimeScopesForRole('host'),
    ...(roomDefaults ? { roomDefaults } : {}),
  });

describe('default room language', () => {
  it('starts a new room in the workspace language', () => {
    const { state } = applyWorkspaceRoomDefaults(
      createMeetRoomSnapshot(),
      hostToken({
        revision: '1',
        assistantLanguage: 'vi-VN',
        settings: { skipLobby: true },
      }),
      true,
      '2026-12-04T03:00:00.000Z'
    );
    expect(state.settings).toMatchObject({
      assistantLanguage: 'vi-VN',
      skipLobby: true,
    });
  });

  it('keeps a language the host chose in the room', () => {
    const chosen = {
      ...createMeetRoomSnapshot(),
      settings: { shareNotes: false, assistantLanguage: 'en-US' as const },
      settingsOverrides: ['assistantLanguage' as const],
    };
    const { state } = applyWorkspaceRoomDefaults(
      chosen,
      hostToken({ revision: '2', assistantLanguage: 'vi-VN', settings: {} }),
      true,
      '2026-12-04T03:00:00.000Z'
    );
    expect(state.settings?.assistantLanguage).toBe('en-US');
  });

  it('carries the language beside the strict settings object', () => {
    // A Worker without the field strips it rather than rejecting the token.
    const parsed = meetRoomDefaultsTokenSchema.parse({
      revision: '1',
      assistantLanguage: 'vi-VN',
      settings: {},
    });
    expect(parsed.assistantLanguage).toBe('vi-VN');
    expect(
      meetRoomDefaultsTokenSchema
        .omit({ assistantLanguage: true })
        .safeParse({ revision: '1', assistantLanguage: 'vi-VN', settings: {} })
        .success
    ).toBe(true);
  });
});

describe('programming explanation language', () => {
  const sessionId = '00000000-0000-4000-8000-000000000012';
  const host = {
    accountId: 'guest',
    userId: 'guest',
    role: 'host',
    scopes: ['meet:server'],
    limits: meetRoomLimitsSchema.parse({}),
    meetingId: 'meeting',
    displayName: 'Editor',
  } as MeetRealtimeTokenPayload;
  const generation = '00000000-0000-4000-8000-000000000010';
  const room = (assistantLanguage?: 'vi-VN' | 'ja-JP'): RoomServiceState => ({
    ...createMeetRoomSnapshot(),
    settings: {
      shareNotes: false,
      programming: {
        kind: 'problem',
        id: '00000000-0000-4000-8000-000000000013',
        language: 'python',
      },
      ...(assistantLanguage ? { assistantLanguage } : {}),
    },
    presence: { joined: createMeetPresence(host, '2026-11-18T00:00:00Z') },
    programmingMira: { generation, presence: null },
    miraPrivate: {
      choices: {
        guest: {
          choice: 'continue',
          version: '2026-11-13-private-v1',
          meetingId: 'meeting',
          accountId: host.userId,
          revision: 1,
          recordedAt: 1,
        },
      },
      sessions: { guest: [sessionId] },
    },
  });
  const start = {
    action: 'programming.miraPresence',
    phase: 'start',
    attempt: { id: '00000000-0000-4000-8000-000000000011', generation },
    revision: 1,
    source: 'chat',
    context: {
      filePath: 'app.py',
      startLine: 1,
      endLine: 2,
      original: 'print(1)',
      digest: 'a'.repeat(64),
      intent: 'explain',
    },
  };

  it('returns the room language when a coding request starts', () => {
    expect(roomService(room('vi-VN'), host, start)?.body).toMatchObject({
      roomLanguage: 'vi',
    });
    expect(roomService(room(), host, start)?.body).not.toHaveProperty(
      'roomLanguage'
    );
    expect(roomService(room('ja-JP'), host, start)?.body).not.toHaveProperty(
      'roomLanguage'
    );
  });
});
