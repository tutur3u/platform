import { passesMeetAiOperatorControls } from '@tuturuuu/realtime/meet';
import type { RoomMiraVoiceEndReason } from '@tuturuuu/realtime/meet';
import type { LiveBillingState } from '../live/billing';
import type { LiveEnvironment } from '../live/storage';
import type { AdapterCleanup, RoomVoiceTicket, VoiceSource } from './contracts';

export const STORAGE = 'voice';
export const CHECK_MS = 2_500;
export const LEASE_MS = 5_000;
export const IDLE_MS = 45_000;
export const MAX_ADAPTERS = 5;
// Pausing closes microphone adapters and resuming opens them again; this
// durable total bounds reopen churn (and provider reconnects) per session.
export const MAX_ADAPTER_CLAIMS = 16;
export const MAX_DAILY_STARTS = 4;
export const DAY_MS = 86_400_000;
export const STARTS_KEY = 'starts';
export const MAX_CLEANUP_ATTEMPTS = 3;
export const SESSION_MAX_MS = 5 * 60_000;
export const MAX_ACCOUNT_CHECKS = Math.ceil(SESSION_MAX_MS / CHECK_MS) + 1;

export type VoiceEnvironment = LiveEnvironment & {
  MEET_ROOM_VOICE_ENABLED?: string;
  MEET_MIRA_PROACTIVE_DISABLED?: string;
};
export type VoiceState = {
  ticket: RoomVoiceTicket;
  stopped: boolean;
  mediaClaims: number;
  adapters: AdapterCleanup[];
  billing?: LiveBillingState;
  roomReleased: boolean;
  cleanupAttempts: number;
  endReason?: RoomMiraVoiceEndReason;
};
export type MediaSocket = {
  source: VoiceSource | null;
  nonce: string;
  socket?: WebSocket;
  receivedBytes: number;
  connectedAt?: number;
  adapter?: AdapterCleanup;
  dropped?: true;
};

export const sourceKey = (source: VoiceSource) =>
  `${source.sessionId}/${source.trackName}`;

export const roomVoiceOperatorAllows = (
  env: VoiceEnvironment,
  ticket: Pick<RoomVoiceTicket, 'workspaceId'>
) =>
  env.MEET_ROOM_VOICE_ENABLED === 'true' &&
  passesMeetAiOperatorControls(ticket.workspaceId, env);

export const adapterCapacityReached = (
  media: readonly MediaSocket[],
  saved: Pick<VoiceState, 'mediaClaims'>
) =>
  media.filter((slot) => !slot.dropped).length >= MAX_ADAPTERS ||
  saved.mediaClaims >= MAX_ADAPTER_CLAIMS;

/** The heard microphones to report to the room; undefined when unchanged. */
export function sourceSlotsUpdate(
  media: readonly MediaSocket[],
  saved: Pick<VoiceState, 'mediaClaims'>,
  reported?: string
) {
  const slots = media.flatMap(({ source, dropped, adapter }) =>
    source && !dropped && adapter
      ? [{ sessionId: source.sessionId, trackName: source.trackName }]
      : []
  );
  const update = { slots, atCapacity: adapterCapacityReached(media, saved) };
  const key = JSON.stringify(update);
  if (key === reported || (!reported && !slots.length)) return;
  return { update, key };
}
