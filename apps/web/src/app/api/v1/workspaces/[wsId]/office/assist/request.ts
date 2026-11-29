import { z } from 'zod';
import {
  sheetsFormulaRequestSchema,
  slidesOutlineRequestSchema,
} from '@/lib/office/assist';

export const requestSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('slides_deck'),
    input: slidesOutlineRequestSchema,
  }),
  z.strictObject({
    kind: z.literal('sheets_formula'),
    input: sheetsFormulaRequestSchema,
  }),
]);

export type OfficeSuggestionRequest = z.infer<typeof requestSchema>;
