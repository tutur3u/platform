import { z } from 'zod';
import { SAMPLE_FORMAT, SAMPLE_TYPES, type SamplePack } from './types';

const both = (most: number) => z.object({ en: z.string().trim().min(1).max(most), vi: z.string().trim().min(1).max(most) });
const lines = z.array(z.string().trim().min(1).max(120)).min(1).max(8);

/** The description of a pack. More than this in it is ignored. */
export const samplePack: z.ZodType<SamplePack> = z.object({
  format: z.literal(SAMPLE_FORMAT),
  id: z.string().regex(/^[a-z][a-z-]{0,39}$/),
  name: both(60),
  story: both(300),
  notice: both(300).optional(),
  inside: z.object({ en: lines, vi: lines }),
  questions: z.array(z.object({ language: z.enum(['en', 'vi']), text: z.string().trim().min(1).max(500) })).max(12),
  preview: z.array(z.string().min(1).max(1_000)).max(8),
  files: z.partialRecord(z.enum(SAMPLE_TYPES), z.number().int().positive()),
  bytes: z.number().int().positive().max(100 * 1024 * 1024),
  unpacked: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  version: z.string().regex(/^\d{1,4}(\.\d{1,4}){0,2}$/).optional(),
});
