import { z } from 'zod';

export const PERSONAL_CHAT_STAGING_MS = 2 * 60_000;

const accounting = z.strictObject({
  runId: z.uuid(),
  candidate: z
    .strictObject({
      index: z.union([z.literal(0), z.literal(1)]),
      payerWorkspaceId: z.uuid(),
      canFallback: z.literal(true).optional(),
    })
    .optional(),
  actualCredits: z.number().nonnegative(),
  providerCostUsd: z.number().nonnegative().optional(),
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  latencyMs: z.number().int().nonnegative().optional(),
  searchCount: z.number().int().nonnegative().optional(),
  usageSource: z.enum([
    'provider',
    'unavailable',
    'observed_partial',
    'unpriced_partial',
  ]),
});

/** This is a server-only room receipt payload. Answer text never enters billing. */
export const personalChatFinalizationSchema = z.discriminatedUnion('status', [
  accounting.extend({
    status: z.literal('succeeded'),
    answer: z.string().min(1).max(16_000),
  }),
  accounting.extend({ status: z.literal('failed') }),
]);

export type PersonalChatFinalization = z.infer<
  typeof personalChatFinalizationSchema
>;
