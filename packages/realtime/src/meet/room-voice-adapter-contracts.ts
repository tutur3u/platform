import { z } from 'zod';

const providerId = z.string().regex(/^[a-z0-9_-]{1,128}$/iu);
const source = z.strictObject({
  sessionId: providerId,
  trackName: z.string().min(1).max(256),
});
const create = {
  voiceId: z.uuid(),
  nonce: z.uuid(),
};

export const roomVoiceAdapterCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('ingest'), ...create }),
  z.strictObject({ action: z.literal('egress'), ...create, source }),
  z.strictObject({
    action: z.literal('close'),
    adapterId: providerId,
    voiceId: z.uuid(),
    closeProof: z.string().regex(/^[a-f0-9]{64}$/u),
  }),
]);

export const roomVoiceAdapterSync = z.object({
  sources: z.array(source),
  voice: z.object({ muted: z.boolean() }),
});

export const roomVoiceAdapterResponse = z.object({
  tracks: z
    .array(
      z.object({
        adapterId: providerId.optional(),
        sessionId: providerId.optional(),
        errorCode: z.string().optional(),
      })
    )
    .length(1),
});
