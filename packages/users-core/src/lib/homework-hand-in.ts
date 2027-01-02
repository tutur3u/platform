import { z } from 'zod';
import { HOMEWORK_ITEM_LIMIT, HOMEWORK_SCORE_LIMIT } from './post-homework';

/** What a homework question asks families to hand in, and their answers. */

const MB = 1024 * 1024;
export const HAND_IN_FILE_KINDS = ['image', 'video', 'audio', 'pdf'] as const;
export type HandInFileKind = (typeof HAND_IN_FILE_KINDS)[number];

/** The most one question may ask for. `minutes` is the length of one file. */
export const HAND_IN_LIMITS = {
  image: { files: 10, bytes: 10 * MB, types: ['image/jpeg', 'image/png'] },
  video: {
    files: 3,
    bytes: 100 * MB,
    types: ['video/mp4', 'video/quicktime'],
    minutes: 3,
  },
  audio: { files: 3, bytes: 20 * MB, types: ['audio/mp4'], minutes: 10 },
  pdf: { files: 3, bytes: 20 * MB, types: ['application/pdf'] },
} as const satisfies Record<
  HandInFileKind,
  { files: number; bytes: number; types: readonly string[]; minutes?: number }
>;
export const HAND_IN_TEXT_LIMIT = 2000;

const count = (kind: HandInFileKind) => ({
  min: z.number().int().min(0).max(HAND_IN_LIMITS[kind].files),
  max: z.number().int().min(1).max(HAND_IN_LIMITS[kind].files),
});
const inOrder = ({ min, max }: { min: number; max: number }) => min <= max;
/** Left out when every type is welcome. */
const types = <T extends string>(all: readonly [T, ...T[]]) =>
  z
    .array(z.enum(all))
    .min(1)
    .max(all.length)
    .refine((value) => new Set(value).size === value.length)
    .optional();

export const HandInSchema = z
  .strictObject({
    image: z
      .strictObject({
        ...count('image'),
        types: types(HAND_IN_LIMITS.image.types),
      })
      .refine(inOrder),
    video: z
      .strictObject({
        ...count('video'),
        types: types(HAND_IN_LIMITS.video.types),
        minutes: z.number().int().min(1).max(HAND_IN_LIMITS.video.minutes),
      })
      .refine(inOrder),
    audio: z.strictObject(count('audio')).refine(inOrder),
    pdf: z.strictObject(count('pdf')).refine(inOrder),
    text: z.strictObject({ required: z.boolean() }),
  })
  .partial()
  .refine((value) => Object.values(value).some((part) => part !== undefined));
export type HandIn = z.infer<typeof HandInSchema>;

export const HandInsSchema = z
  .record(z.guid(), HandInSchema)
  .refine((value) => Object.keys(value).length <= HOMEWORK_ITEM_LIMIT);
export const DeadlineSchema = z.iso.datetime({ offset: true });

export const HomeworkAnswersSchema = z
  .record(
    z.guid(),
    z.strictObject({
      files: z
        .array(z.uuid())
        .max(
          HAND_IN_FILE_KINDS.reduce(
            (sum, kind) => sum + HAND_IN_LIMITS[kind].files,
            0
          )
        ),
      text: z.string().trim().max(HAND_IN_TEXT_LIMIT),
    })
  )
  .refine((value) => Object.keys(value).length <= HOMEWORK_ITEM_LIMIT);
export type HomeworkAnswers = z.infer<typeof HomeworkAnswersSchema>;

export const HOMEWORK_COMMENT_LIMIT = 1000;
/** What staff say about each question of handed in work. */
export const HomeworkReviewSchema = z
  .record(
    z.guid(),
    z.strictObject({
      /** A question that did not pass can be handed in again. */
      passed: z.boolean(),
      score: z.number().min(0).max(HOMEWORK_SCORE_LIMIT).nullable(),
      comment: z
        .string()
        .trim()
        .max(HOMEWORK_COMMENT_LIMIT)
        .transform((value) => value || null)
        .nullable(),
    })
  )
  .refine((value) => Object.keys(value).length <= HOMEWORK_ITEM_LIMIT);
export type HomeworkReview = z.infer<typeof HomeworkReviewSchema>;

/** Leaves out the questions that passed: they are closed. */
export const openQuestions = <T>(
  byQuestion: Record<string, T>,
  review: HomeworkReview | null | undefined
): Record<string, T> =>
  Object.fromEntries(
    Object.entries(byQuestion).filter(([id]) => !review?.[id]?.passed)
  );

export type HandInFile = {
  id: string;
  itemId: string;
  kind: HandInFileKind;
  mime: string;
  seconds: number | null;
};

/** A phone rounds the length of a recording it stopped at the limit. */
const SPARE_SECONDS = 2;

/** Whether one question takes a file like this. */
export function takesFile(
  handIn: HandIn | undefined,
  { kind, mime, seconds }: Pick<HandInFile, 'kind' | 'mime' | 'seconds'>
) {
  const asked = handIn?.[kind];
  if (!asked) return false;
  const allowed: readonly string[] =
    ('types' in asked && asked.types) || HAND_IN_LIMITS[kind].types;
  const minutes =
    'minutes' in asked
      ? asked.minutes
      : kind === 'audio'
        ? HAND_IN_LIMITS.audio.minutes
        : null;
  return (
    allowed.includes(mime) &&
    (minutes === null ||
      seconds === null ||
      seconds <= minutes * 60 + SPARE_SECONDS)
  );
}

/**
 * Whether the answers fit what the questions ask for. A draft may still miss
 * parts; handing in may not.
 */
export function checkAnswers(
  handIns: Record<string, HandIn>,
  answers: HomeworkAnswers,
  files: HandInFile[],
  complete: boolean
): 'ok' | 'invalid' | 'missing' {
  const known = new Map(files.map((file) => [file.id, file]));
  let missing = false;
  let empty = true;
  for (const id of Object.keys(answers)) {
    if (!handIns[id]) return 'invalid';
  }
  for (const [id, handIn] of Object.entries(handIns)) {
    const answer = answers[id] ?? { files: [], text: '' };
    const given = answer.files.map((file) => known.get(file));
    if (new Set(answer.files).size !== answer.files.length) return 'invalid';
    if (given.some((file) => file?.itemId !== id || !takesFile(handIn, file))) {
      return 'invalid';
    }
    if (answer.text && !handIn.text) return 'invalid';
    if (answer.files.length > 0 || answer.text) empty = false;
    if (handIn.text?.required && !answer.text) missing = true;
    for (const kind of HAND_IN_FILE_KINDS) {
      const asked = handIn[kind];
      if (!asked) continue;
      const held = given.filter((file) => file?.kind === kind).length;
      if (held > asked.max) return 'invalid';
      if (held < asked.min) missing = true;
    }
  }
  return complete && (missing || empty) ? 'missing' : 'ok';
}
