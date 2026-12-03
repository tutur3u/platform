import {
  meetAssistantLanguageSchema,
  meetRealtimeTokenPayloadSchema,
} from '@tuturuuu/realtime/meet';
import { z } from 'zod';

const mode = z.enum(['addressed', 'proactive']);
export const roomVoiceTicket = z.strictObject({
  id: z.uuid(),
  meetingId: z.uuid(),
  workspaceId: z.uuid(),
  ownerId: z.uuid(),
  displayName: z.string().max(256),
  isHost: z.boolean(),
  expiresAt: z.number().int().positive(),
  mode,
  payer: z.strictObject({
    workspaceId: z.uuid(),
    actorId: z.uuid(),
    kind: z.enum(['host_workspace', 'workspace_key', 'personal', 'workspace']),
  }),
  keyRef: z.string().max(60).optional(),
  /** Meeting language resolved at invite; older tickets fall back to English. */
  language: meetAssistantLanguageSchema.optional(),
  eventRoom: meetRealtimeTokenPayloadSchema.shape.eventRoom,
});
export type RoomVoiceTicket = z.infer<typeof roomVoiceTicket>;

const providerId = z.string().regex(/^[a-z0-9_-]{1,128}$/iu);
export const voiceAdapter = z.object({
  adapterId: providerId,
  closeProof: z.string().regex(/^[a-f0-9]{64}$/u),
  sessionId: providerId.optional(),
});
export type AdapterCleanup = Pick<
  z.infer<typeof voiceAdapter>,
  'adapterId' | 'closeProof'
>;
export const voiceSource = z.object({
  sessionId: providerId,
  trackName: z.string().min(1).max(256),
  accountId: z.uuid().optional(),
  spokenFence: z.string().max(256).optional(),
});
export type VoiceSource = z.infer<typeof voiceSource>;
const phase = z.enum(['listening', 'hearing-you', 'thinking', 'speaking']);
export const voiceRoomSync = z.strictObject({
  voice: z.object({
    id: z.uuid(),
    expiresAt: z.number().int().positive(),
    mode,
    muted: z.boolean(),
    speaking: z.boolean(),
    phase: phase.optional(),
    sourceHearing: z.literal(true).optional(),
    inputLevel: z.number().int().min(0).max(100).optional(),
    consentedCount: z.number().int().nonnegative().optional(),
  }),
  sources: z.array(voiceSource).max(4),
});

export const roomVoiceDailyLimit = z.object({
  code: z.literal('MIRA_ROOM_VOICE_DAILY_LIMIT'),
  resetAt: z.iso.datetime(),
});
