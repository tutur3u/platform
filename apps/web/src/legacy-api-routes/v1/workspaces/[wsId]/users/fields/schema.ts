import {
  MAX_LONG_TEXT_LENGTH,
  MAX_NAME_LENGTH,
  MAX_SHORT_TEXT_LENGTH,
} from '@tuturuuu/utils/constants';
import { z } from 'zod';

const possibleValuesSchema = z
  .array(z.string().max(MAX_NAME_LENGTH))
  .nullish()
  .transform((values) => {
    const filled = values?.filter((value) => value !== '') ?? [];
    return filled.length > 0 ? filled : null;
  });

/**
 * The fields a client may set. The workspace comes from the route, the id and
 * the creation time from the database.
 */
export const userFieldCreateSchema = z.object({
  name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
  type: z.string().min(1).max(MAX_SHORT_TEXT_LENGTH),
  description: z.string().max(MAX_LONG_TEXT_LENGTH).nullish(),
  default_value: z.string().max(MAX_LONG_TEXT_LENGTH).nullish(),
  notes: z.string().max(MAX_LONG_TEXT_LENGTH).nullish(),
  possible_values: possibleValuesSchema,
});

export const userFieldUpdateSchema = userFieldCreateSchema.partial({
  name: true,
  type: true,
});
