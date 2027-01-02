import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  MAX_LONG_TEXT_LENGTH,
  MAX_MEDIUM_TEXT_LENGTH,
  MAX_NAME_LENGTH,
} from '@tuturuuu/utils/constants';
import { z } from 'zod';
import {
  type MessageContent,
  messageText,
  parseMessageContent,
} from '../message-content';
import {
  DeadlineSchema,
  type HandIn,
  HandInsSchema,
} from '../homework-hand-in';
import { HOMEWORK_NOTE_LIMIT, postMediaIds } from '../post-format';
import {
  HOMEWORK_DESCRIPTION_LIMIT,
  type HomeworkItem,
  HomeworkItemsSchema,
} from '../post-homework';

/** The database takes 64 KB of `jsonb`, which it writes with more spaces. */
const MAX_BYTES = 56_000;

const formatted = z.unknown().transform((value, ctx): MessageContent => {
  const content = parseMessageContent(value);
  if (content) return content;
  ctx.addIssue({ code: 'custom', message: 'Unsupported formatted text' });
  return z.NEVER;
});

const textFields = {
  title: z.string().max(MAX_NAME_LENGTH).nullable().optional(),
  content: z.string().max(MAX_LONG_TEXT_LENGTH).nullable().optional(),
  notes: z.string().max(MAX_MEDIUM_TEXT_LENGTH).nullable().optional(),
  /** When given, `content` becomes its plain text. */
  formatted_content: formatted.nullable().optional(),
};
export const CreatePostSchema = z.object(textFields);
export const UpdatePostSchema = z
  .strictObject({
    ...textFields,
    homework_content: HomeworkItemsSchema.optional(),
    /** Saved with the items it belongs to. */
    homework_details: z
      .strictObject({
        note: z
          .strictObject({
            text: z.string().trim().max(HOMEWORK_NOTE_LIMIT),
            content: formatted.nullable(),
          })
          .nullable(),
        items: z.record(z.guid(), formatted),
        hand_in: HandInsSchema.optional(),
        deadline: DeadlineSchema.optional(),
      })
      .optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required',
  })
  .refine((value) => !value.homework_details || value.homework_content, {
    message: 'Homework details need the homework',
  });

type PostBody = z.infer<typeof UpdatePostSchema>;
type PostPatch = {
  title?: string | null;
  content?: string | null;
  notes?: string | null;
  formatted_content?: MessageContent | null;
  homework_content?: HomeworkItem[];
  homework_details_content?: {
    note: { text: string; content: MessageContent | null } | null;
    items: Record<string, MessageContent>;
    hand_in?: Record<string, HandIn>;
    deadline?: string;
  } | null;
};

const fits = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length <= MAX_BYTES;

/**
 * The columns to save and the files they show. The plain text always comes
 * from the formatted text, so the two say the same. Null when a text is too
 * long or belongs to no homework item.
 */
export function postPatch({
  homework_details: details,
  ...fields
}: PostBody): { patch: PostPatch; mediaIds: string[] } | null {
  const patch: PostPatch = { ...fields };
  if (fields.formatted_content) {
    patch.content = messageText(fields.formatted_content);
    if (
      patch.content.length > MAX_LONG_TEXT_LENGTH ||
      !fits(fields.formatted_content)
    ) {
      return null;
    }
  }
  if (details) {
    const known = new Set(fields.homework_content?.map((item) => item.id));
    const handIn = details.hand_in ?? {};
    const named = [...Object.keys(details.items), ...Object.keys(handIn)];
    if (named.some((id) => !known.has(id))) return null;
    patch.homework_content = fields.homework_content?.map((item) => {
      const content = details.items[item.id];
      return content
        ? { ...item, description: messageText(content) || null }
        : item;
    });
    const text = details.note?.content
      ? messageText(details.note.content)
      : (details.note?.text ?? '');
    const note = text ? { text, content: details.note?.content ?? null } : null;
    if (
      text.length > HOMEWORK_NOTE_LIMIT ||
      patch.homework_content?.some(
        (item) => (item.description?.length ?? 0) > HOMEWORK_DESCRIPTION_LIMIT
      )
    ) {
      return null;
    }
    patch.homework_details_content =
      note || named.length > 0 || details.deadline
        ? {
            note,
            items: details.items,
            ...(Object.keys(handIn).length > 0 && { hand_in: handIn }),
            ...(details.deadline && { deadline: details.deadline }),
          }
        : null;
    if (!fits(patch.homework_details_content)) return null;
  }
  return {
    patch,
    mediaIds: postMediaIds([
      fields.formatted_content,
      details?.note?.content,
      ...Object.values(details?.items ?? {}),
    ]),
  };
}

/** Formatted posts and homework to hand in are part of the expanded features. */
export const needsEducationExtras = ({ patch }: { patch: PostPatch }) =>
  Boolean(patch.formatted_content || patch.homework_details_content?.hand_in);

/**
 * Keeps the files a post is about to show. Answers false when one is missing,
 * unchecked or from another workspace; the post must not be saved then.
 */
export async function keepPostMedia(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  mediaIds: string[]
) {
  if (mediaIds.length === 0) return true;
  const { data, error } = await sbAdmin
    .schema('private')
    .from('user_group_post_media')
    .update({ used_at: new Date().toISOString() })
    .eq('ws_id', wsId)
    .in('id', mediaIds)
    .not('ready_at', 'is', null)
    .is('removing_at', null)
    .select('id');
  if (error) throw error;
  return data.length === mediaIds.length;
}
