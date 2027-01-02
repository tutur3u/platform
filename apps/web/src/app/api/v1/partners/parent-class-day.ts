import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  HAND_IN_FILE_KINDS,
  HomeworkAnswersSchema,
  HomeworkReviewSchema,
} from '@tuturuuu/users-core/lib/homework-hand-in';
import {
  postMediaIds,
  readHomeworkDetails,
  readPostContent,
} from '@tuturuuu/users-core/lib/post-format';
import { readHomeworkItems } from '@tuturuuu/users-core/lib/post-homework';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { signMedia } from '@/lib/rich-media/files';
import {
  callPrivate,
  notFound,
  type Parent,
  type ParentHandler,
  type PortalParams,
  unavailable,
} from './parent-responses';

/** Only the parent app's API signs files in this folder. */
export const HOMEWORK_FOLDER = '.tuturuuu/homework';
const POST_FOLDER = '.tuturuuu/class-posts';

const moment = z.iso.datetime({ offset: true }).nullable();
const answers = HomeworkAnswersSchema.nullable();
/** As private.read_partner_parent_class_day returns it. */
const stored = z.strictObject({
  wsId: z.guid(),
  postId: z.guid(),
  contactId: z.guid(),
  content: z.string().nullable(),
  formatted_content: z.unknown(),
  homework_content: z.unknown(),
  homework_details_content: z.unknown(),
  version: z.number().int().min(0),
  draft: answers,
  answers,
  submittedAt: moment,
  // Databases without marking leave these out.
  review: HomeworkReviewSchema.nullable().default(null),
  returnedAt: moment.default(null),
  files: z.array(
    z.strictObject({
      id: z.uuid(),
      itemId: z.guid(),
      kind: z.enum(HAND_IN_FILE_KINDS),
      path: z.string().startsWith(`${HOMEWORK_FOLDER}/`),
      mime: z.string(),
      seconds: z.number().nullable(),
    })
  ),
});
export type StoredClassDay = z.infer<typeof stored>;

export const dayArgs = (
  { id, partner }: Parent,
  { childId, dailyId }: PortalParams
) => {
  const ids = z.tuple([z.uuid(), z.uuid()]).safeParse([childId, dailyId]).data;
  return (
    ids && {
      p_partner: partner,
      p_parent_id: id,
      p_child_id: ids[0].toLowerCase(),
      p_release_id: ids[1].toLowerCase(),
    }
  );
};

/** The class day, `null` when this parent cannot read it. */
export async function findClassDay(
  args: NonNullable<ReturnType<typeof dayArgs>>
): Promise<StoredClassDay | null> {
  const { data, error } = await callPrivate(
    'read_partner_parent_class_day',
    args
  );
  if (error) throw error;
  return data === null ? null : stored.parse(data);
}

/** A file that cannot be reached now leaves the words readable. */
const link = (wsId: string, path: string, mime: string) =>
  signMedia(wsId, path, mime).catch(() => null);

/**
 * One class day with its formatted text, what to hand in and the child's work.
 * Links to files work for an hour. Where they are stored is never sent.
 */
export const readClassDay: ParentHandler = async (_request, parent, params) => {
  const args = dayArgs(parent, params);
  if (!args) return notFound();
  const day = await findClassDay(args).catch(() => undefined);
  if (day === undefined) return unavailable();
  if (day === null) return notFound();

  const content = readPostContent(day);
  const details = readHomeworkDetails(day);
  const shown = postMediaIds([
    content,
    details.note?.content,
    ...Object.values(details.items),
  ]);
  const named = new Set(
    [day.draft, day.answers].flatMap((work) =>
      Object.values(work ?? {}).flatMap(({ files }) => files)
    )
  );
  const [media, files] = await Promise.all([
    readPostFiles(day.wsId, shown),
    Promise.all(
      day.files
        .filter(({ id }) => named.has(id))
        .map(async ({ path, mime, ...file }) => ({
          ...file,
          url: await link(day.wsId, path, mime),
        }))
    ),
  ]);
  return NextResponse.json({
    day: {
      id: args.p_release_id,
      content,
      note: details.note,
      deadline: details.deadline ?? null,
      homework: readHomeworkItems(day.homework_content).map((item) => ({
        id: item.id,
        title: item.title,
        description: item.description,
        content: details.items[item.id] ?? null,
        handIn: details.hand_in?.[item.id] ?? null,
      })),
      media: media.filter(({ url }) => url !== null),
      version: day.version,
      draft: day.draft,
      answers: day.answers,
      submittedAt: day.submittedAt,
      review: day.review,
      returnedAt: day.returnedAt,
      files,
    },
  });
};

async function readPostFiles(wsId: string, ids: string[]) {
  if (ids.length === 0) return [];
  const db = await createAdminClient({ noCookie: true });
  const { data, error } = await db
    .schema('private')
    .from('user_group_post_media')
    .select('id, path, mime')
    .eq('ws_id', wsId)
    .in('id', ids)
    .like('path', `${POST_FOLDER}/%`)
    .not('ready_at', 'is', null)
    .is('removing_at', null);
  if (error) throw error;
  return Promise.all(
    data.map(async ({ id, mime, path }) => ({
      id,
      url: await link(wsId, path, mime),
    }))
  );
}

const handIns = z.array(
  z.strictObject({
    id: z.uuid(),
    handIn: z.boolean(),
    deadline: moment,
    submittedAt: moment,
    returnedAt: moment.default(null),
    /** A question has to be done again. */
    redo: z.boolean().default(false),
  })
);

/**
 * Adds `more` to the days that have formatted text or homework to hand in, so
 * the app knows to read them in full. Without it the days stay readable.
 */
export async function withHandIns<T extends { id: string }>(
  owner: Record<string, string>,
  daily: T[] | null
) {
  if (!daily?.length) return daily;
  try {
    const { data, error } = await callPrivate(
      'read_partner_parent_hand_ins',
      owner
    );
    if (error) throw error;
    const found = new Map(
      handIns.parse(data).map(({ id, ...more }) => [id, more])
    );
    return daily.map((day) => {
      const more = found.get(day.id);
      return more ? { ...day, more } : day;
    });
  } catch (error) {
    console.error('Failed to read homework to hand in', {
      code: (error as { code?: unknown }).code,
    });
    return daily;
  }
}
