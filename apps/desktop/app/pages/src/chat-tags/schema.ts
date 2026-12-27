import { z } from 'zod';
import { PAGE_ID } from '../chat-page/types';
import { TAGS_MOST } from './sent';

const id = z.string().min(1).max(PAGE_ID);
const outside = z.literal(true).optional();
const at = z.tuple([z.int().min(0), z.int().min(1)]).refine(([start, end]) => end > start).optional();
/** One field of a record is part of the shape, and refused until only that field can be sent. */
const tag = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('record'), id, at, outside }),
  z.strictObject({ type: z.literal('dataset'), id, at, outside }),
  z.strictObject({ type: z.literal('chat'), id, at, outside }),
]);

/** The tags as the browser sends them: ids, places, and whether the box had said that it is outside. Anything else in them is refused, so no text can come along by mistake. */
export const tagsSchema = z.array(tag).max(TAGS_MOST);
