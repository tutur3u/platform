'use client';

import {
  MEET_SAME_ROOM_TELEMETRY_INTERVAL_MS,
  type MeetSameRoomAudioGroup,
} from '@tuturuuu/realtime/meet';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioOverlapMonitor } from '../lib/audio-overlap-monitor';
import type { MeetRoomController } from '../lib/room-controller';
import {
  existingAccountAudio,
  overlapPairKey,
  overlapPeers,
} from '../lib/shared-audio-policy';
import {
  evaluateSameRoomPolicy,
  generateSameRoomCode,
  type LateJoinerPrompt,
  normalizeSameRoomCode,
  type SameRoomMembership,
  selectLateJoinerPrompt,
} from '../same-room-audio/policy';
import { createSameRoomTelemetryAccumulator } from '../same-room-audio/telemetry-client';

export type AudioProtectionReason =
  | 'overlap'
  | 'another-device'
  | 'disconnected';
type Mode = 'own' | 'protected' | 'shared';
interface Protection {
  mode: Mode;
  reason?: AudioProtectionReason;
  peerId?: string;
  peerName?: string;
}

export interface SharedRoomAudioOptions {
  /** Server app switch (`MEET_SAME_ROOM_AUDIO_ENABLED`, default off). */
  sameRoomGroupsEnabled?: boolean;
  callId?: string;
}

export type SameRoomActionResult = { ok: true } | { ok: false; error: string };

/** Local echo protection and feature-flagged same-room audio group coordination. */
export function useSharedRoomAudio(
  room: MeetRoomController,
  active = true,
  options?: SharedRoomAudioOptions
) {
  const sameRoomGroupsEnabled = Boolean(
    options?.sameRoomGroupsEnabled && room.state.sameRoomAudioEnabled
  );
  const [protection, setProtection] = useState<Protection>({ mode: 'own' });
  const protectionRef = useRef(protection);
  const roomRef = useRef(room);
  roomRef.current = room;
  const [open, setOpen] = useState(false);
  const [automaticSuggestion, setAutomaticSuggestion] = useState(false);
  const [groupBusy, setGroupBusy] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);
  const [failoverNotice, setFailoverNotice] = useState(false);
  const [dismissedCodes, setDismissedCodes] = useState<string[]>([]);
  const promptedCodes = useRef(new Set<string>());
  const previousMembership = useRef<SameRoomMembership['kind']>('none');
  const monitor = useRef<AudioOverlapMonitor | null>(null);
  const ignoredPairs = useRef(new Map<string, string>());
  const ignoredAccounts = useRef(new Set<string>());
  const telemetryRef = useRef(createSameRoomTelemetryAccumulator());
  const companionMutedOnceRef = useRef(false);
  const sameRoomGroupsEnabledRef = useRef(sameRoomGroupsEnabled);
  sameRoomGroupsEnabledRef.current = sameRoomGroupsEnabled;

  const sameRoomGroups = sameRoomGroupsEnabled
    ? (room.state.sameRoomAudioGroups ?? [])
    : [];
  const callId = options?.callId ?? room.state.roomId ?? 'call';

  const policy = useMemo(
    () =>
      evaluateSameRoomPolicy({
        callId,
        groups: sameRoomGroups,
        selfUserId: room.state.selfUserId,
        participants: room.state.participants,
        connected: room.connectionStatus === 'open',
      }),
    [
      callId,
      sameRoomGroups,
      room.state.selfUserId,
      room.state.participants,
      room.connectionStatus,
    ]
  );

  const isCompanion =
    sameRoomGroupsEnabled && policy.membership.kind === 'companion';
  const sameRoomMembership: SameRoomMembership['kind'] = sameRoomGroupsEnabled
    ? policy.membership.kind
    : 'none';
  const sameRoomMembershipRef = useRef<SameRoomMembership['kind']>('none');
  sameRoomMembershipRef.current = sameRoomMembership;
  const sameRoomGroup: MeetSameRoomAudioGroup | null =
    sameRoomGroupsEnabled && policy.membership.kind !== 'none'
      ? policy.membership.group
      : null;
  const availableGroups: readonly MeetSameRoomAudioGroup[] =
    sameRoomGroupsEnabled && policy.membership.kind === 'none'
      ? policy.membership.availableGroups
      : [];

  const dismissedSet = useMemo(() => new Set(dismissedCodes), [dismissedCodes]);
  const lateJoinerPrompt: LateJoinerPrompt | null = useMemo(
    () =>
      selectLateJoinerPrompt({
        enabled: sameRoomGroupsEnabled && active,
        membership: policy.membership,
        groups: sameRoomGroups,
        participants: room.state.participants,
        selfUserId: room.state.selfUserId,
        dismissedGroupCodes: dismissedSet,
        detectedPeerId:
          protection.mode === 'protected' ? protection.peerId : undefined,
      }),
    [
      sameRoomGroupsEnabled,
      active,
      policy.membership,
      sameRoomGroups,
      room.state.participants,
      room.state.selfUserId,
      dismissedSet,
      protection.mode,
      protection.peerId,
    ]
  );

  const change = useCallback((next: Protection) => {
    protectionRef.current = next;
    setProtection(next);
  }, []);
  const mute = useCallback(() => {
    for (const track of roomRef.current.localStream?.getAudioTracks() ?? [])
      track.enabled = false;
    return roomRef.current.muteMicrophone();
  }, []);
  const protect = useCallback(
    (peerId: string, reason: AudioProtectionReason) => {
      if (protectionRef.current.mode === 'protected') return;
      change({
        mode: 'protected',
        peerId,
        reason,
        peerName:
          roomRef.current.state.participants[peerId]?.displayName ??
          protectionRef.current.peerName,
      });
      void mute().catch(() => undefined);
      setAutomaticSuggestion(true);
      setOpen(true);
    },
    [change, mute]
  );

  const groupMemberIdsRef = useRef<ReadonlySet<string>>(new Set());
  groupMemberIdsRef.current = new Set(sameRoomGroup?.memberUserIds ?? []);

  const candidates = useCallback(() => {
    const current = roomRef.current;
    const local = current.localStream?.getAudioTracks()[0];
    return overlapPeers(current.state, current.remoteMedia).filter(
      (peer) =>
        !groupMemberIdsRef.current.has(peer.userId) &&
        !ignoredAccounts.current.has(peer.userId) &&
        ignoredPairs.current.get(peer.userId) !==
          overlapPairKey(local, peer.track)
    );
  }, []);

  const flushTelemetry = useCallback(() => {
    if (
      !sameRoomGroupsEnabledRef.current ||
      roomRef.current.connectionStatus !== 'open'
    ) {
      return;
    }
    const delta = telemetryRef.current.take();
    if (delta) roomRef.current.reportSameRoomAudioTelemetry?.(delta);
  }, []);

  useEffect(() => {
    if (!sameRoomGroupsEnabled || !active) {
      telemetryRef.current.reset();
      return;
    }
    const timer = setInterval(
      flushTelemetry,
      MEET_SAME_ROOM_TELEMETRY_INTERVAL_MS
    );
    return () => {
      flushTelemetry();
      clearInterval(timer);
    };
  }, [sameRoomGroupsEnabled, active, flushTelemetry]);

  useEffect(() => {
    if (!isCompanion) companionMutedOnceRef.current = false;
  }, [isCompanion]);

  useEffect(() => {
    if (
      !active ||
      isCompanion ||
      protection.mode !== 'own' ||
      !room.media.audioEnabled
    )
      return;
    const observer = new AudioOverlapMonitor(({ userId }) => {
      if (sameRoomGroupsEnabledRef.current) {
        telemetryRef.current.recordOverlap(
          sameRoomMembershipRef.current !== 'none'
        );
      }
      protect(userId, 'overlap');
    });
    monitor.current = observer;
    observer.start();
    observer.update(
      roomRef.current.localStream?.getAudioTracks()[0],
      candidates()
    );
    return () => {
      observer.stop();
      monitor.current = null;
    };
  }, [
    active,
    isCompanion,
    protection.mode,
    room.media.audioEnabled,
    candidates,
    protect,
  ]);

  useEffect(() => {
    monitor.current?.update(
      room.localStream?.getAudioTracks()[0],
      candidates()
    );
  });

  useEffect(() => {
    if (!active) return;
    if (isCompanion || protection.mode !== 'own') {
      const tracks = room.localStream?.getAudioTracks() ?? [];
      const micActive =
        room.media.audioEnabled || tracks.some((track) => track.enabled);
      if (
        isCompanion &&
        sameRoomGroupsEnabledRef.current &&
        companionMutedOnceRef.current &&
        micActive
      ) {
        telemetryRef.current.recordMutePolicyConflict();
      }
      if (isCompanion) companionMutedOnceRef.current = true;
      if (micActive) {
        void mute().catch(() => {
          if (isCompanion && sameRoomGroupsEnabledRef.current) {
            telemetryRef.current.recordMutePolicyConflict();
            telemetryRef.current.recordClientError('mute_enforce_failed');
          }
        });
      }
      return;
    }
    if (!room.media.audioEnabled) return;
    const duplicate = existingAccountAudio(room.state);
    if (
      duplicate &&
      !groupMemberIdsRef.current.has(duplicate.userId) &&
      !ignoredAccounts.current.has(duplicate.userId)
    )
      protect(duplicate.userId, 'another-device');
  }, [
    active,
    isCompanion,
    protection.mode,
    room.localStream,
    room.media.audioEnabled,
    room.state,
    mute,
    protect,
  ]);

  useEffect(() => {
    if (
      active &&
      !sameRoomGroup &&
      protection.mode === 'shared' &&
      protection.peerId &&
      room.connectionStatus === 'open' &&
      !room.state.participants[protection.peerId]
    )
      protect(protection.peerId, 'disconnected');
  }, [
    active,
    sameRoomGroup,
    protection,
    room.connectionStatus,
    room.state.participants,
    protect,
  ]);

  // Announce automatic primary failover without silently unmuting the microphone.
  useEffect(() => {
    const prev = previousMembership.current;
    const next = sameRoomGroupsEnabled ? policy.membership.kind : 'none';
    previousMembership.current = next;
    if (prev === 'companion' && next === 'primary') {
      setFailoverNotice(true);
      setAutomaticSuggestion(true);
      setOpen(true);
    } else if (next !== 'primary') {
      setFailoverNotice(false);
    }
  }, [sameRoomGroupsEnabled, policy.membership.kind]);

  // Prompt late joiners once per active room group without forcing their mic off.
  useEffect(() => {
    if (!lateJoinerPrompt) return;
    if (promptedCodes.current.has(lateJoinerPrompt.group.code)) return;
    promptedCodes.current.add(lateJoinerPrompt.group.code);
    setAutomaticSuggestion(true);
    setOpen(true);
  }, [lateJoinerPrompt]);

  const prepareJoin = useCallback(
    (requestedMicrophone: boolean) => {
      if (!requestedMicrophone) return false;
      const duplicate = existingAccountAudio(roomRef.current.state, true);
      if (!duplicate) return true;
      protect(duplicate.userId, 'another-device');
      return false;
    },
    [protect]
  );

  const share = useCallback(async () => {
    change({ ...protectionRef.current, mode: 'shared' });
    setOpen(false);
    try {
      await mute();
    } finally {
      if (protectionRef.current.mode === 'shared')
        for (const track of roomRef.current.localStream?.getAudioTracks() ?? [])
          track.enabled = false;
    }
  }, [change, mute]);

  const joinGroup = useCallback(
    async (rawCode: string): Promise<SameRoomActionResult> => {
      if (!sameRoomGroupsEnabled)
        return { ok: false, error: 'same_room_audio_disabled' };
      const code = normalizeSameRoomCode(rawCode);
      if (!code) {
        setGroupError('invalid_code');
        telemetryRef.current.recordClientError('invalid_code');
        return { ok: false, error: 'invalid_code' };
      }
      setGroupBusy(true);
      setGroupError(null);
      try {
        const existing = (roomRef.current.state.sameRoomAudioGroups ?? []).find(
          (group) => group.code === code
        );
        const joiningAsCompanion =
          Boolean(existing) &&
          existing?.primaryUserId !== roomRef.current.state.selfUserId;
        if (joiningAsCompanion) {
          for (const track of roomRef.current.localStream?.getAudioTracks() ??
            [])
            track.enabled = false;
        }
        await roomRef.current.joinSameRoomAudio(code);
        change({ mode: 'own' });
        if (joiningAsCompanion) {
          void mute().catch(() => {
            telemetryRef.current.recordMutePolicyConflict();
            telemetryRef.current.recordClientError('mute_enforce_failed');
          });
        }
        return { ok: true };
      } catch (error) {
        const reason =
          error instanceof Error ? error.message : 'same_room_join_failed';
        setGroupError(reason);
        telemetryRef.current.recordClientError(reason);
        return { ok: false, error: reason };
      } finally {
        setGroupBusy(false);
      }
    },
    [sameRoomGroupsEnabled, change, mute]
  );

  const createGroup = useCallback(
    () => joinGroup(generateSameRoomCode()),
    [joinGroup]
  );

  const leaveGroup = useCallback(async (): Promise<SameRoomActionResult> => {
    if (!sameRoomGroupsEnabled) return { ok: true };
    const leavingCode = sameRoomGroup?.code;
    setGroupBusy(true);
    setGroupError(null);
    setFailoverNotice(false);
    try {
      await roomRef.current.leaveSameRoomAudio();
      if (leavingCode) {
        promptedCodes.current.add(leavingCode);
        setDismissedCodes((current) =>
          current.includes(leavingCode) ? current : [...current, leavingCode]
        );
      }
      change({ mode: 'own' });
      return { ok: true };
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : 'same_room_leave_failed';
      setGroupError(reason);
      telemetryRef.current.recordClientError(reason);
      return { ok: false, error: reason };
    } finally {
      setGroupBusy(false);
    }
  }, [sameRoomGroupsEnabled, sameRoomGroup?.code, change]);

  const claimPrimary = useCallback(async (): Promise<SameRoomActionResult> => {
    if (!sameRoomGroupsEnabled)
      return { ok: false, error: 'same_room_audio_disabled' };
    setGroupBusy(true);
    setGroupError(null);
    setFailoverNotice(false);
    try {
      await roomRef.current.claimSameRoomAudioPrimary();
      change({ mode: 'own' });
      return { ok: true };
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : 'same_room_primary_failed';
      setGroupError(reason);
      telemetryRef.current.recordClientError(reason);
      return { ok: false, error: reason };
    } finally {
      setGroupBusy(false);
    }
  }, [sameRoomGroupsEnabled, change]);

  const dismissLateJoinerPrompt = useCallback(() => {
    if (lateJoinerPrompt) {
      const code = lateJoinerPrompt.group.code;
      setDismissedCodes((current) =>
        current.includes(code) ? current : [...current, code]
      );
    }
    setOpen(false);
  }, [lateJoinerPrompt]);

  const useOwnMicrophone = useCallback(async () => {
    const current = roomRef.current;
    const local = current.localStream?.getAudioTracks()[0];
    for (const peer of overlapPeers(current.state, current.remoteMedia))
      ignoredPairs.current.set(peer.userId, overlapPairKey(local, peer.track));
    const duplicate = existingAccountAudio(current.state, true);
    if (duplicate) ignoredAccounts.current.add(duplicate.userId);
    if (isCompanion) {
      const leavingCode = sameRoomGroup?.code;
      await current.leaveSameRoomAudio();
      if (leavingCode) {
        promptedCodes.current.add(leavingCode);
        setDismissedCodes((list) =>
          list.includes(leavingCode) ? list : [...list, leavingCode]
        );
      }
    }
    setFailoverNotice(false);
    change({ mode: 'own' });
    setOpen(false);
    // Only this explicit user action opens the mic; dismissing a suggestion never does.
    await current.unmuteMicrophone();
  }, [change, isCompanion, sameRoomGroup?.code]);

  const shared = isCompanion || protection.mode === 'shared';
  const microphonePaused = isCompanion || protection.mode !== 'own';

  return {
    ...protection,
    open,
    automaticSuggestion,
    setOpen: (next: boolean) => {
      if (next) setAutomaticSuggestion(false);
      setOpen(next);
    },
    prepareJoin,
    share,
    useOwnMicrophone,
    shared,
    microphonePaused,
    sameRoomGroupsEnabled,
    sameRoomMembership,
    sameRoomGroup,
    availableGroups,
    lateJoinerPrompt,
    failoverNotice,
    groupBusy,
    groupError,
    suppressedMicPublisherIds: sameRoomGroupsEnabled
      ? policy.suppressedMicPublisherIds
      : new Set<string>(),
    createGroup,
    joinGroup,
    leaveGroup,
    claimPrimary,
    flushTelemetry,
    dismissLateJoinerPrompt,
    clearGroupError: () => setGroupError(null),
  };
}
