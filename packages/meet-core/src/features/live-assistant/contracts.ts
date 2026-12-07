import { meetRealtimeTokenPayloadSchema } from '@tuturuuu/realtime/meet';
import { MEET_GEMINI_LIVE_MODEL } from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { z } from 'zod';

export const MEET_LIVE_MODEL = MEET_GEMINI_LIVE_MODEL;
export const liveVoiceSchema = z.enum([
  'Aoede',
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
]);
export const liveAudienceSchema = z.enum(['personal', 'room']);
export type LiveAudience = z.infer<typeof liveAudienceSchema>;
export const liveSessionClaimsSchema = z.object({
  audience: z.literal('meet-live'),
  app: z.enum(['meet', 'parley']).optional(),
  /** Server-resolved scenario session flag for Meet scenario rooms and locked activities. */
  scenario: z.literal(true).optional(),
  eventRoom: meetRealtimeTokenPayloadSchema.shape.eventRoom,
  audioPolicy: z.literal('participant-opt-in').optional(),
  inputSource: z.literal('private-microphone').optional(),
  consentVersion: z.string().min(1).max(80).optional(),
  consentRevision: z.number().int().positive().optional(),
  workspaceAuthority: z
    .enum(['verified-personal', 'workspace-admin'])
    .optional(),
  sessionId: z.uuid(),
  meetingId: z.uuid(),
  ownerId: z.uuid(),
  billingWorkspaceId: z.uuid(),
  mode: liveAudienceSchema,
  /**
   * Decided when the session starts: the meeting and paying workspaces allow
   * Google Search and the session is not paid with a workspace key. Absent
   * on older sessions, which never search.
   */
  webSearch: z.boolean().optional(),
  expiresAt: z.number().int().positive(),
});
export type LiveSessionClaims = z.infer<typeof liveSessionClaimsSchema>;
export const liveMemorySchema = z.object({
  id: z.uuid(),
  content: z.string().trim().min(1).max(1000),
  category: z.enum(['preference', 'fact', 'project']),
  created_at: z.string(),
});
export type LiveMemory = z.infer<typeof liveMemorySchema>;
export const liveClientCommandSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('audio'),
      data: z.string().max(32_000),
      source: z.literal('microphone'),
      accountId: z.string().uuid(),
    })
    .strict(),
  z.object({
    type: z.literal('text'),
    text: z.string().trim().min(1).max(4000),
  }),
  z.object({ type: z.literal('audio.end') }),
  z.object({ type: z.literal('pause'), paused: z.boolean() }),
  z.object({
    type: z.literal('decision'),
    text: z.string().trim().min(1).max(4000).optional(),
    id: z.uuid(),
    approved: z.boolean(),
  }),
  z.object({ type: z.literal('stop') }),
]);
export type LiveClientCommand = z.infer<typeof liveClientCommandSchema>;
export type LiveAssistantEvent =
  | {
      type: 'state';
      state:
        | 'connecting'
        | 'listening'
        | 'paused'
        | 'recovering'
        | 'ended'
        | 'error';
      detail?: string;
    }
  | {
      type: 'history';
      turns: Array<{ role: 'user' | 'assistant'; text: string; at: string }>;
    }
  | { type: 'audio'; data: string; sampleRate: number }
  | {
      type: 'transcript';
      role: 'user' | 'assistant';
      text: string;
      finished?: boolean;
    }
  | {
      type: 'review';
      id: string;
      action: 'share' | 'remember' | 'workspace' | 'quiz_arena';
      toolName?: string;
      timezone?: string;
      args?: Record<string, unknown>;
      text: string;
      status: 'pending' | 'processing' | 'approved' | 'denied' | 'failed';
    }
  | {
      type: 'context';
      checkpoints: number;
      retainedTurns: number;
      compressed: boolean;
    }
  | { type: 'usage'; costUsd: number; incomplete: boolean }
  | { type: 'interrupt' };

/** True for standalone Parley sessions and Meet sessions with a server-verified scenario claim. */
export function isLiveScenarioSession(
  claims: Pick<LiveSessionClaims, 'app' | 'scenario'>
): boolean {
  return claims.app === 'parley' || claims.scenario === true;
}

/** Legacy room mixers cannot honor individual microphone exclusions. */
export function acceptsLiveAudio(claims: LiveSessionClaims) {
  return (
    claims.mode === 'personal' && claims.inputSource === 'private-microphone'
  );
}
