import { describe, expect, it } from 'vitest';
import {
  admitOrHold,
  applyMeetRoomCommand,
  createMeetRoomSnapshot,
  getMeetRealtimeScopesForRole,
  type MeetRealtimeTokenPayload,
  type MeetRoomSnapshot,
  meetRealtimeTokenPayloadSchema,
} from './index';
import { createRoomUsage } from './room-usage';

const HOST_ID = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';
const QA_GUEST_ID = '4b320da6-6c8a-43fe-b1bf-09fbe77303f9';
const REAL_GUEST_ID = 'c1f0c9b7-1a4e-4b0c-9d0a-0a1c2b3d4e5f';
const NOW = '2026-11-29T10:00:00.000Z';
const CLASS_FEATURES = {
  attendance: true,
  timer: false,
  quizArena: false,
  liveActivities: false,
  classroomTools: false,
};

function makeToken(
  overrides: Partial<MeetRealtimeTokenPayload> = {}
): MeetRealtimeTokenPayload {
  const role = overrides.role ?? 'host';
  return meetRealtimeTokenPayloadSchema.parse({
    exp: Math.floor(Date.parse(NOW) / 1000) + 600,
    limits: {},
    meetingId: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f',
    mode: 'call',
    role,
    roomId: 'workspace:meeting',
    scopes: getMeetRealtimeScopesForRole(role),
    userId: role === 'host' ? HOST_ID : REAL_GUEST_ID,
    wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
    ...overrides,
  });
}

describe('Meet realtime QA analytics and billing exclusion', () => {
  it('excludes QA-tagged guests from lobby-admitted attendance, usage.devices, and usage.report', () => {
    const hostToken = makeToken({ role: 'host', userId: HOST_ID });
    const qaGuestToken = makeToken({
      role: 'speaker',
      admission: 'lobby',
      guest: true,
      guestTurnstileVerified: true,
      displayName: 'QA Guest',
      userId: QA_GUEST_ID,
      accountId: QA_GUEST_ID,
      qaTest: true,
      qaTag: 'qa-meet-guest:abcd1234',
      excludeAnalytics: true,
      excludeBilling: true,
    });
    const realGuestToken = makeToken({
      role: 'speaker',
      admission: 'lobby',
      guest: true,
      guestTurnstileVerified: true,
      displayName: 'Real Guest',
      userId: REAL_GUEST_ID,
      accountId: REAL_GUEST_ID,
    });

    let state: MeetRoomSnapshot = {
      ...createMeetRoomSnapshot(),
      usage: createRoomUsage(NOW),
    };
    state = admitOrHold(state, hostToken, NOW, CLASS_FEATURES).state;
    state = admitOrHold(state, qaGuestToken, NOW, CLASS_FEATURES).state;
    state = admitOrHold(state, realGuestToken, NOW, CLASS_FEATURES).state;

    expect(state.waiting[QA_GUEST_ID]?.excludeAnalytics).toBe(true);
    expect(state.waiting[QA_GUEST_ID]?.excludeBilling).toBe(true);
    expect(state.waiting[REAL_GUEST_ID]?.excludeAnalytics).toBeUndefined();

    // Admit both guests from the lobby.
    state = applyMeetRoomCommand(state, {
      message: {
        type: 'admission.decide',
        userId: QA_GUEST_ID,
        admit: true,
      },
      now: NOW,
      token: hostToken,
      classFeatures: CLASS_FEATURES,
    }).state;
    state = applyMeetRoomCommand(state, {
      message: {
        type: 'admission.decide',
        userId: REAL_GUEST_ID,
        admit: true,
      },
      now: NOW,
      token: hostToken,
      classFeatures: CLASS_FEATURES,
    }).state;

    // Real guest is counted in usage.devices and attendance; QA guest is excluded.
    expect(state.usage?.devices[QA_GUEST_ID]).toBeUndefined();
    expect(state.usage?.devices[REAL_GUEST_ID]).toBe(true);
    expect(
      state.attendance?.some((entry) => entry.deviceUserId === QA_GUEST_ID)
    ).toBe(false);
    expect(
      state.attendance?.some((entry) => entry.deviceUserId === REAL_GUEST_ID)
    ).toBe(true);

    // QA guest usage.report is ignored; real guest usage.report is counted.
    state = applyMeetRoomCommand(state, {
      message: {
        type: 'usage.report',
        reportId: 'r1',
        bytesReceived: 500_000,
      },
      now: NOW,
      token: qaGuestToken,
      classFeatures: CLASS_FEATURES,
    }).state;
    expect(state.usage?.receivedBytes).toBe(0);
    expect(Object.keys(state.usage?.reports ?? {})).toHaveLength(0);

    state = applyMeetRoomCommand(state, {
      message: {
        type: 'usage.report',
        reportId: 'r1',
        bytesReceived: 12_345,
      },
      now: NOW,
      token: realGuestToken,
      classFeatures: CLASS_FEATURES,
    }).state;
    expect(state.usage?.receivedBytes).toBe(12_345);
  });

  it('excludes direct-admitted QA accounts from attendance on admitOrHold and presence.join', () => {
    const qaHostToken = makeToken({
      role: 'host',
      userId: HOST_ID,
      displayName: 'QA Staff Host',
      qaTest: true,
      excludeAnalytics: true,
      excludeBilling: true,
    });
    let state = admitOrHold(
      createMeetRoomSnapshot(),
      qaHostToken,
      NOW,
      CLASS_FEATURES
    ).state;
    expect(state.attendance ?? []).toHaveLength(0);

    state = applyMeetRoomCommand(state, {
      message: {
        type: 'presence.join',
        displayName: 'QA Staff Host',
        media: {
          audioEnabled: false,
          screenEnabled: false,
          videoEnabled: false,
        },
      },
      now: NOW,
      token: qaHostToken,
      classFeatures: CLASS_FEATURES,
    }).state;
    expect(state.attendance ?? []).toHaveLength(0);
  });
});
