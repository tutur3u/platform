import { z } from 'zod';
import { shorten } from './shorten';
import { PAGE_FIELDS, PAGE_FILES, PAGE_ID, PAGE_IDS, PAGE_KEY, PAGE_TEXT } from './types';

const id = z.string().min(1).max(PAGE_ID);
const text = z.string().min(1).max(PAGE_TEXT);
/** Someone can search for any text, so a long one is shortened and never refused. */
const search = z.string().min(1);
/** The longest a calendar can show, and as far as repeats are worked out elsewhere. */
const DAYS = 100;
const filter = z.strictObject({ in: z.array(z.string().max(PAGE_TEXT)).max(200).optional(), from: text.optional(), to: text.optional(), text: search.optional() });

/** The page as the browser sends it. Anything else in it is refused, so no text of a page can come along by mistake. */
export const pageSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('record'), id }),
  z.strictObject({ kind: z.enum(['selected', 'focus']), ids: z.array(id).min(1).max(PAGE_IDS), of: z.int().min(1).max(1_000_000).optional() }),
  z.strictObject({ kind: z.literal('files'), ids: z.array(id).min(1).max(PAGE_FILES) }),
  z.strictObject({ kind: z.literal('calendar'), from: z.iso.date(), to: z.iso.date() })
    .refine(({ from, to }) => from <= to && Date.parse(to) - Date.parse(from) <= DAYS * 86_400_000),
  z.strictObject({
    kind: z.literal('dataset'), dataset: id.optional(), q: search.optional(), tag: text.optional(), status: z.enum(['open', 'overdue', 'done']).optional(),
    f: z.record(z.string().regex(PAGE_KEY), filter).refine((value) => Object.keys(value).length <= PAGE_FIELDS).optional(), cut: z.literal(true).optional(),
  }).transform((page) => shorten(page)),
]);
