import type {
  MeetRealtimePresence,
  MeetSameRoomAudioGroup,
} from '@tuturuuu/realtime/meet';
import { describe, expect, it } from 'vitest';
import { shouldPlayRoomAudio } from './group';
import {
  evaluateSameRoomPolicy,
  generateSameRoomCode,
  normalizeSameRoomCode,
  SAME_ROOM_CODE_LENGTH,
  selectLateJoinerPrompt,
} from './policy';

function participant(
  userId: string,
  displayName: string,
  audioEnabled = true
): MeetRealtimePresence {
  return {
    userId,
    displayName,
    joinedAt: '2026-11-29T03:00:00.000Z',
    lastSeenAt: '2026-11-29T03:00:00.000Z',
    role: 'speaker',
    media: { audioEnabled, videoEnabled: false, screenEnabled: false },
  };
}

const participants: Record<string, MeetRealtimePresence> = {
  alice: participant('alice', 'Alice', true),
  bob: participant('bob', 'Bob', false),
  carol: participant('carol', 'Carol', true),
  remote: participant('remote', 'Remote', true),
};

const roomGroup: MeetSameRoomAudioGroup = {
  code: 'ROOM42',
  primaryUserId: 'alice',
  memberUserIds: ['alice', 'bob'],
  createdAt: '2026-11-29T03:00:00.000Z',
};

describe('same-room pairing code helpers', () => {
  it('generates valid uppercase alphanumeric codes and normalizes input', () => {
    const code = generateSameRoomCode(() => 0.25);
    expect(code).toHaveLength(SAME_ROOM_CODE_LENGTH);
    expect(normalizeSameRoomCode(code)).toBe(code);
    expect(normalizeSameRoomCode('  room42 ')).toBe('ROOM42');
    expect(normalizeSameRoomCode('abc')).toBeNull();
    expect(normalizeSameRoomCode('ROOM-42')).toBeNull();
  });
});

describe('same-room mute policy', () => {
  it('allows the designated primary to play remote mics while suppressing room peers', () => {
    const policy = evaluateSameRoomPolicy({
      callId: 'meeting-1',
      groups: [roomGroup],
      selfUserId: 'alice',
      participants,
      connected: true,
    });

    expect(policy.membership.kind).toBe('primary');
    expect(policy.shouldMuteLocalMic).toBe(false);
    expect(policy.shouldSuppressAllPlayback).toBe(false);
    // Same-room peer Bob is suppressed; remote participants play normally.
    expect(policy.suppressedMicPublisherIds.has('bob')).toBe(true);
    expect(policy.suppressedMicPublisherIds.has('remote')).toBe(false);
    expect(policy.suppressedMicPublisherIds.has('carol')).toBe(false);
    if (policy.membership.kind === 'primary') {
      expect(
        shouldPlayRoomAudio(policy.membership.roomGroup, 'alice', {
          kind: 'screen',
          publisherId: 'bob',
          muted: false,
        })
      ).toBe(true);
    }
  });

  it('auto-mutes microphone and speakers on companion devices', () => {
    const policy = evaluateSameRoomPolicy({
      callId: 'meeting-1',
      groups: [roomGroup],
      selfUserId: 'bob',
      participants,
      connected: true,
    });

    expect(policy.membership.kind).toBe('companion');
    expect(policy.shouldMuteLocalMic).toBe(true);
    expect(policy.shouldSuppressAllPlayback).toBe(true);
    expect(policy.suppressedMicPublisherIds.has('alice')).toBe(true);
    expect(policy.suppressedMicPublisherIds.has('remote')).toBe(true);
  });

  it('leaves non-group participants with normal audio and exposes active groups', () => {
    const policy = evaluateSameRoomPolicy({
      callId: 'meeting-1',
      groups: [roomGroup],
      selfUserId: 'carol',
      participants,
      connected: true,
    });

    expect(policy.membership).toEqual({
      kind: 'none',
      availableGroups: [roomGroup],
    });
    expect(policy.shouldMuteLocalMic).toBe(false);
    expect(policy.shouldSuppressAllPlayback).toBe(false);
    expect(policy.suppressedMicPublisherIds.size).toBe(0);
  });
});

describe('late joiner prompt selection', () => {
  it('prompts an ungrouped late joiner when an active same-room group exists', () => {
    const policy = evaluateSameRoomPolicy({
      callId: 'meeting-1',
      groups: [roomGroup],
      selfUserId: 'carol',
      participants,
      connected: true,
    });

    const prompt = selectLateJoinerPrompt({
      enabled: true,
      membership: policy.membership,
      groups: [roomGroup],
      participants,
      selfUserId: 'carol',
      dismissedGroupCodes: new Set(),
    });
    expect(prompt).toEqual({
      group: roomGroup,
      peerId: 'alice',
      peerName: 'Alice',
      reason: 'existing-group',
    });

    // Dismissing silences re-prompts for that group.
    expect(
      selectLateJoinerPrompt({
        enabled: true,
        membership: policy.membership,
        groups: [roomGroup],
        participants,
        selfUserId: 'carol',
        dismissedGroupCodes: new Set(['ROOM42']),
      })
    ).toBeNull();

    // Flag off never prompts.
    expect(
      selectLateJoinerPrompt({
        enabled: false,
        membership: policy.membership,
        groups: [roomGroup],
        participants,
        selfUserId: 'carol',
        dismissedGroupCodes: new Set(),
      })
    ).toBeNull();
  });

  it('prioritizes an acoustically detected peer over an arbitrary first group', () => {
    const secondGroup: MeetSameRoomAudioGroup = {
      code: 'ROOM99',
      primaryUserId: 'remote',
      memberUserIds: ['remote'],
      createdAt: '2026-11-29T03:01:00.000Z',
    };
    const policy = evaluateSameRoomPolicy({
      callId: 'meeting-1',
      groups: [roomGroup, secondGroup],
      selfUserId: 'carol',
      participants,
      connected: true,
    });

    const prompt = selectLateJoinerPrompt({
      enabled: true,
      membership: policy.membership,
      groups: [roomGroup, secondGroup],
      participants,
      selfUserId: 'carol',
      dismissedGroupCodes: new Set(),
      detectedPeerId: 'remote',
    });
    expect(prompt).toEqual({
      group: secondGroup,
      peerId: 'remote',
      peerName: 'Remote',
      reason: 'detected',
    });
  });
});
