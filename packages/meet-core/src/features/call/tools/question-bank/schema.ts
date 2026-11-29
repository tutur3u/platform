import {
  arenaConfigInputSchema,
  arenaQuestionInputSchema,
  MAX_ARENA_TILES,
} from '@tuturuuu/realtime/meet/room-quiz-arena';
import { z } from 'zod';

export const bankMetadata = z.strictObject({
  subject: z.string().trim().max(60),
  grade: z.string().trim().max(40),
  topic: z.string().trim().max(100),
  tags: z.array(z.string().trim().min(1).max(40)).max(10),
});

const bankIdentity = { id: z.uuid(), revision: z.uuid() };
const questionEntry = bankMetadata.extend({
  question: arenaQuestionInputSchema,
});

export const bankListRow = bankMetadata.extend({
  ...bankIdentity,
  prompt: z.string(),
});

export const bankFilter = bankMetadata.omit({ tags: true }).extend({
  search: z.string().trim().max(120),
  tag: z.string().trim().max(40),
  after: z.uuid().optional(),
});

export const bankActionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('bank_list'), filter: bankFilter }),
  z.strictObject({
    action: z.literal('bank_save'),
    entries: z
      .array(questionEntry.extend({ id: z.uuid() }))
      .min(1)
      .max(60),
  }),
  z.strictObject({ action: z.literal('bank_read'), id: z.uuid() }),
  questionEntry.extend({ action: z.literal('bank_edit'), ...bankIdentity }),
  z.strictObject({ action: z.literal('bank_delete'), ...bankIdentity }),
  z.strictObject({
    action: z.literal('bank_reuse'),
    ids: z
      .array(z.uuid())
      .min(1)
      .max(MAX_ARENA_TILES)
      .refine((ids) => new Set(ids).size === ids.length),
    title: z.string().trim().min(1).max(120),
    category: z.string().trim().min(1).max(55),
    config: arenaConfigInputSchema,
  }),
]);

export type BankAction = z.input<typeof bankActionSchema>;
export type BankMetadata = z.infer<typeof bankMetadata>;
export type BankListRow = z.infer<typeof bankListRow>;
export type BankFilter = z.infer<typeof bankFilter>;

export type BankResult = {
  bankRows?: BankListRow[];
  bankNext?: string;
  bankQuestion?: z.output<typeof arenaQuestionInputSchema>;
};
