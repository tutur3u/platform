// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type {
  MeetRealtimePresence,
  MeetSameRoomAudioGroup,
} from '@tuturuuu/realtime/meet';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_CALL_STATE } from '../lib/call-state';
import type { MeetRoomController } from '../lib/room-controller';
import { useSharedRoomAudio } from './use-shared-room-audio';

const monitor = vi.hoisted(() => ({
  report: undefined as undefined | ((peer: { userId: string }) => void),
  stop: vi.fn(),
}));
vi.mock('../lib/audio-overlap-monitor', () => ({
  AudioOverlapMonitor: class {
    constructor(report: typeof monitor.report) {
      monitor.report = report;
    }
    start() {}
    update() {}
    stop() {
      monitor.stop();
    }
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function makeRoom({
  selfUserId = 'bob',
  sameRoomAudioEnabled = true,
  groups = [] as MeetSameRoomAudioGroup[],
  audioEnabled = true,
} = {}) {
  const mic = { id: 'mic-1', enabled: audioEnabled, readyState: 'live' };
  const participants: Record<string, MeetRealtimePresence> = {
    alice: {
      userId: 'alice',
      accountId: 'acc-alice',
      displayName: 'Alice',
      joinedAt: '2026-11-29T03:00:00.000Z',
      lastSeenAt: '2026-11-29T03:00:00.000Z',
      role: 'host',
      media: { audioEnabled: true, videoEnabled: false, screenEnabled: false },
    },
    bob: {
      userId: 'bob',
      accountId: 'acc-bob',
      displayName: 'Bob',
      joinedAt: '2026-11-29T03:01:00.000Z',
      lastSeenAt: '2026-11-29T03:01:00.000Z',
      role: 'speaker',
      media: { audioEnabled, videoEnabled: false, screenEnabled: false },
    },
    remote: {
      userId: 'remote',
      accountId: 'acc-remote',
      displayName: 'Remote',
      joinedAt: '2026-11-29T03:00:30.000Z',
      lastSeenAt: '2026-11-29T03:00:30.000Z',
      role: 'speaker',
      media: { audioEnabled: true, videoEnabled: false, screenEnabled: false },
    },
  };

  const room = {
    localStream: { getAudioTracks: () => [mic] },
    media: { audioEnabled },
    remoteMedia: {},
    connectionStatus: 'open',
    state: {
      ...INITIAL_CALL_STATE,
      roomId: 'ws:call-1',
      selfUserId,
      participants,
      sameRoomAudioEnabled,
      sameRoomAudioGroups: groups,
    },
    muteMicrophone: vi.fn(async () => {
      mic.enabled = false;
      room.media.audioEnabled = false;
    }),
    unmuteMicrophone: vi.fn(async () => {
      mic.enabled = true;
      room.media.audioEnabled = true;
    }),
    joinSameRoomAudio: vi.fn(async () => []),
    leaveSameRoomAudio: vi.fn(async () => []),
    claimSameRoomAudioPrimary: vi.fn(async () => []),
    reportSameRoomAudioTelemetry: vi.fn(),
  } as unknown as MeetRoomController;

  return { room, mic };
}

describe('useSharedRoomAudio with same-room audio groups', () => {
  it('stays completely off when the feature flag is disabled', async () => {
    const existingGroup: MeetSameRoomAudioGroup = {
      code: 'ROOM42',
      primaryUserId: 'alice',
      memberUserIds: ['alice'],
      createdAt: '2026-11-29T03:00:00.000Z',
    };
    const { room, mic } = makeRoom({
      sameRoomAudioEnabled: true,
      groups: [existingGroup],
    });

    const { result } = renderHook(() =>
      useSharedRoomAudio(room, true, { sameRoomGroupsEnabled: false })
    );
    expect(result.current.sameRoomGroupsEnabled).toBe(false);
    expect(result.current.lateJoinerPrompt).toBeNull();
    expect(result.current.open).toBe(false);
    expect(mic.enabled).toBe(true);

    const joinResult = await act(() => result.current.joinGroup('ROOM42'));
    expect(joinResult).toEqual({
      ok: false,
      error: 'same_room_audio_disabled',
    });
    expect(room.joinSameRoomAudio).not.toHaveBeenCalled();
  });

  it('prompts a late joiner without force-muting and auto-mutes once they join', async () => {
    const existingGroup: MeetSameRoomAudioGroup = {
      code: 'ROOM42',
      primaryUserId: 'alice',
      memberUserIds: ['alice'],
      createdAt: '2026-11-29T03:00:00.000Z',
    };
    const { room, mic } = makeRoom({ groups: [existingGroup] });

    const { result, rerender } = renderHook(
      ({ value }) =>
        useSharedRoomAudio(value, true, {
          sameRoomGroupsEnabled: true,
          callId: 'meeting-1',
        }),
      { initialProps: { value: room } }
    );

    // Late joiner gets clear prompt while mic remains under their control.
    expect(result.current.lateJoinerPrompt?.peerName).toBe('Alice');
    expect(result.current.open).toBe(true);
    expect(mic.enabled).toBe(true);
    expect(result.current.shared).toBe(false);

    // Accepting joins the group and mutes mic + speakers immediately.
    await act(() => result.current.joinGroup('ROOM42'));
    expect(room.joinSameRoomAudio).toHaveBeenCalledWith('ROOM42');
    expect(mic.enabled).toBe(false);

    // Server broadcasts updated membership with Bob as companion.
    rerender({
      value: {
        ...room,
        state: {
          ...room.state,
          sameRoomAudioGroups: [
            {
              ...existingGroup,
              memberUserIds: ['alice', 'bob'],
            },
          ],
        },
      },
    });
    expect(result.current.sameRoomMembership).toBe('companion');
    expect(result.current.shared).toBe(true);
    expect(result.current.microphonePaused).toBe(true);

    // Replacement audio tracks stay muted while in companion mode.
    const replacementTrack = { id: 'mic-2', enabled: true, readyState: 'live' };
    rerender({
      value: {
        ...room,
        localStream: {
          getAudioTracks: () => [replacementTrack],
        } as unknown as MediaStream,
        state: {
          ...room.state,
          sameRoomAudioGroups: [
            {
              ...existingGroup,
              memberUserIds: ['alice', 'bob'],
            },
          ],
        },
      },
    });
    expect(replacementTrack.enabled).toBe(false);
  });

  it('restores playback on primary failover without silently unmuting mic', () => {
    const initialGroup: MeetSameRoomAudioGroup = {
      code: 'ROOM42',
      primaryUserId: 'alice',
      memberUserIds: ['alice', 'bob'],
      createdAt: '2026-11-29T03:00:00.000Z',
    };
    const { room, mic } = makeRoom({ groups: [initialGroup] });

    const { result, rerender } = renderHook(
      ({ value }) =>
        useSharedRoomAudio(value, true, { sameRoomGroupsEnabled: true }),
      { initialProps: { value: room } }
    );

    expect(result.current.sameRoomMembership).toBe('companion');
    expect(result.current.shared).toBe(true);
    expect(mic.enabled).toBe(false);

    // Alice leaves and the server promotes Bob to primary.
    rerender({
      value: {
        ...room,
        state: {
          ...room.state,
          sameRoomAudioGroups: [
            {
              ...initialGroup,
              primaryUserId: 'bob',
              memberUserIds: ['bob'],
            },
          ],
        },
      },
    });
    expect(result.current.sameRoomMembership).toBe('primary');
    expect(result.current.shared).toBe(false);
    expect(result.current.failoverNotice).toBe(true);
    expect(result.current.open).toBe(true);
    expect(room.unmuteMicrophone).not.toHaveBeenCalled();
  });

  it('supports one-tap leave-group without re-prompting for the left group', async () => {
    const group: MeetSameRoomAudioGroup = {
      code: 'ROOM42',
      primaryUserId: 'alice',
      memberUserIds: ['alice', 'bob'],
      createdAt: '2026-11-29T03:00:00.000Z',
    };
    const { room } = makeRoom({ groups: [group] });

    const { result, rerender } = renderHook(
      ({ value }) =>
        useSharedRoomAudio(value, true, { sameRoomGroupsEnabled: true }),
      { initialProps: { value: room } }
    );
    expect(result.current.sameRoomMembership).toBe('companion');
    expect(result.current.shared).toBe(true);

    await act(() => result.current.leaveGroup());
    expect(room.leaveSameRoomAudio).toHaveBeenCalledOnce();

    // Server removes Bob while Alice stays in ROOM42.
    rerender({
      value: {
        ...room,
        state: {
          ...room.state,
          sameRoomAudioGroups: [
            {
              ...group,
              memberUserIds: ['alice'],
            },
          ],
        },
      },
    });
    expect(result.current.sameRoomMembership).toBe('none');
    expect(result.current.shared).toBe(false);
    expect(result.current.microphonePaused).toBe(false);
    expect(result.current.lateJoinerPrompt).toBeNull();
  });

  it('rejects malformed manual codes locally without calling signaling', async () => {
    const { room } = makeRoom({ groups: [] });
    const { result } = renderHook(() =>
      useSharedRoomAudio(room, true, { sameRoomGroupsEnabled: true })
    );

    const invalid = await act(() => result.current.joinGroup('bad'));
    expect(invalid).toEqual({ ok: false, error: 'invalid_code' });
    expect(result.current.groupError).toBe('invalid_code');
    expect(room.joinSameRoomAudio).not.toHaveBeenCalled();

    act(() => result.current.flushTelemetry());
    expect(room.reportSameRoomAudioTelemetry).toHaveBeenCalledWith({
      clientErrors: { invalid_code: 1 },
    });
  });

  it('reports overlap detections separately while ungrouped vs grouped', () => {
    const ungrouped = makeRoom({ groups: [] });
    const first = renderHook(() =>
      useSharedRoomAudio(ungrouped.room, true, { sameRoomGroupsEnabled: true })
    );
    act(() => monitor.report?.({ userId: 'alice' }));
    act(() => first.result.current.flushTelemetry());
    expect(ungrouped.room.reportSameRoomAudioTelemetry).toHaveBeenCalledWith({
      overlapUngrouped: 1,
    });
    first.unmount();

    const group: MeetSameRoomAudioGroup = {
      code: 'ROOM42',
      primaryUserId: 'bob',
      memberUserIds: ['bob', 'alice'],
      createdAt: '2026-11-29T03:00:00.000Z',
    };
    const grouped = makeRoom({ selfUserId: 'bob', groups: [group] });
    const second = renderHook(() =>
      useSharedRoomAudio(grouped.room, true, { sameRoomGroupsEnabled: true })
    );
    expect(second.result.current.sameRoomMembership).toBe('primary');
    act(() => monitor.report?.({ userId: 'remote' }));
    act(() => second.result.current.flushTelemetry());
    expect(grouped.room.reportSameRoomAudioTelemetry).toHaveBeenCalledWith({
      overlapGrouped: 1,
    });
  });

  it('reports companion mute-policy conflicts only when a mic re-opens after companion entry', () => {
    const group: MeetSameRoomAudioGroup = {
      code: 'ROOM42',
      primaryUserId: 'alice',
      memberUserIds: ['alice', 'bob'],
      createdAt: '2026-11-29T03:00:00.000Z',
    };
    const { room, mic } = makeRoom({
      selfUserId: 'bob',
      groups: [group],
      audioEnabled: true,
    });

    const { result, rerender } = renderHook(
      ({ value }) =>
        useSharedRoomAudio(value, true, { sameRoomGroupsEnabled: true }),
      { initialProps: { value: room } }
    );
    // Initial companion auto-mute is expected, not a mute-policy conflict.
    act(() => result.current.flushTelemetry());
    expect(room.reportSameRoomAudioTelemetry).not.toHaveBeenCalled();

    // A later device swap or permission race re-enables the mic while still companion.
    mic.enabled = true;
    rerender({
      value: {
        ...room,
        media: { audioEnabled: true },
        localStream: {
          getAudioTracks: () => [mic],
        } as unknown as MediaStream,
      },
    });
    act(() => result.current.flushTelemetry());
    expect(room.reportSameRoomAudioTelemetry).toHaveBeenCalledWith({
      mutePolicyConflicts: 1,
    });
  });

  it('emits zero telemetry when same-room audio is disabled', () => {
    const { room } = makeRoom({ sameRoomAudioEnabled: false, groups: [] });
    const { result } = renderHook(() =>
      useSharedRoomAudio(room, true, { sameRoomGroupsEnabled: false })
    );
    act(() => monitor.report?.({ userId: 'alice' }));
    act(() => result.current.flushTelemetry());
    expect(room.reportSameRoomAudioTelemetry).not.toHaveBeenCalled();
  });
});
