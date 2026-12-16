import {
  type MeetRealtimeTokenPayload,
  mediaCleanupFenced,
} from '../../../packages/realtime/src/meet';
import { rearmStoppedMediaCleanup } from '../../../packages/realtime/src/meet/room-cleanup';
import { observeRoomConnections } from '../../../packages/realtime/src/meet/room-lifecycle';
import type { createMeetRoomSocketDelivery } from '../../../packages/realtime/src/meet/room';
import type { RoomServiceState } from '../../../packages/realtime/src/meet/room-service';
import { meetTranscriptConsentView } from '../../../packages/realtime/src/meet/room-transcript-consent';
import {
  CONSENT_CONNECTION_LEASE_MS,
  consentConnectionDeadline,
  consentHeartbeatAhead,
} from './room-transcript-liveness';

export function createRoomTranscriptAuthority(
  state: () => DurableObjectState,
  snapshot: () => RoomServiceState,
  delivery: ReturnType<typeof createMeetRoomSocketDelivery<WebSocket>>,
  env: () => { MEET_MEDIA_CLEANUP_DISABLED?: string }
) {
  let signature: string | undefined;
  let previousLeases = new Map<string, number>();
  function connections(now: number, room: RoomServiceState) {
    const continuous = new Set<string>();
    const live = new Map<string, number>();
    const declining = new Set<string>();
    const ahead = new Set<string>();
    for (const socket of state().getWebSockets()) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      const token = delivery.tokenOf(socket);
      if (!token || !room.presence[token.userId] || room.waiting[token.userId])
        continue;
      const accountId = token.accountId ?? token.userId;
      const choice = room.transcriptConsent?.choices[accountId];
      // An admitted participant's open socket keeps their room-capture veto
      // even when its lease is too old to authorize capture. A Decline that
      // a Start or Stop closed still counts: closing asks again, and the
      // person stays in the consent set until they answer or leave.
      if (
        room.selfCapture?.mode !== 'self' &&
        choice?.meetingId === token.meetingId &&
        choice?.choice === 'decline'
      )
        declining.add(token.userId);
      const attachment = delivery.attachmentOf(socket);
      const joinedAt =
        attachment?.consentConnectedAt ??
        Date.parse(room.presence[token.userId]?.lastSeenAt ?? '');
      const heartbeat = state().getWebSocketAutoResponseTimestamp?.(socket);
      const deadline = consentConnectionDeadline(joinedAt, heartbeat, now);
      if (consentHeartbeatAhead(heartbeat, now)) ahead.add(token.userId);
      if (deadline !== undefined) {
        live.set(token.userId, Math.max(live.get(token.userId) ?? 0, deadline));
        const previous = previousLeases.get(token.userId);
        if (
          previous !== undefined &&
          deadline - CONSENT_CONNECTION_LEASE_MS < previous
        )
          continuous.add(token.userId);
      }
    }
    return {
      live,
      continuous,
      transcriptUsers: new Set([...live.keys(), ...declining, ...ahead]),
      // A member seen only through a heartbeat ahead of the clock blocks
      // capture but has no lease, so the room grants nothing until it does.
      transcriptExpiresAt:
        live.size === 0 || [...ahead].some((userId) => !live.has(userId))
          ? 0
          : Math.min(...live.values()),
    };
  }
  function refresh(
    room = snapshot(),
    now = Date.now(),
    leases = connections(now, room)
  ) {
    const active = room.transcriptConsent?.active;
    const token =
      active && room.selfCapture?.mode !== 'self'
        ? state()
            .getWebSockets()
            .map(delivery.tokenOf)
            .find(
              (candidate) =>
                candidate &&
                (candidate.accountId ?? candidate.userId) === active.accountId
            )
        : undefined;
    const interrupted = [...previousLeases.keys()].some(
      (id) => !leases.continuous.has(id)
    );
    previousLeases = leases.live;
    const grant = token
      ? meetTranscriptConsentView(room, token, now, leases.transcriptUsers)
          .captureGrant
      : undefined;
    const next =
      grant && active
        ? JSON.stringify([active.sessionId, ...grant.participantIds.sort()])
        : undefined;
    if (signature === next && (!next || !interrupted)) return room;
    signature = next;
    const revision = Math.max(
      now,
      (room.transcriptConsent?.captureRevision ?? 0) + 1
    );
    delivery.broadcast([{ type: 'transcript.capture.invalidated', revision }]);
    return room.transcriptConsent
      ? {
          ...room,
          transcriptConsent: {
            ...room.transcriptConsent,
            captureRevision: revision,
          },
        }
      : room;
  }
  const observeConnections = (
    excluded?: WebSocket,
    token?: MeetRealtimeTokenPayload
  ) => {
    const room = snapshot();
    // An admitted join, or a leave, retries audio the room gave up closing.
    // A refused join does not, and neither does the cleanup stop fence.
    const retry =
      token &&
      (excluded !== undefined || !!room.presence[token.userId]) &&
      !mediaCleanupFenced(env().MEET_MEDIA_CLEANUP_DISABLED);
    return observeRoomConnections(
      retry ? rearmStoppedMediaCleanup(room, Date.now()) : room,
      delivery.connectedUsers(excluded),
      Date.now(),
      token
    );
  };
  return {
    sample() {
      const now = Date.now();
      const room = snapshot();
      const leases = connections(now, room);
      const { transcriptUsers, transcriptExpiresAt } = leases;
      return {
        snapshot: refresh(room, now, leases),
        lease: {
          transcriptUsers,
          transcriptExpiresAt,
          transcriptObservedAt: now,
        },
      };
    },
    observeConnections,
    refresh,
  };
}
