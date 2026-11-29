import {
  upskiiLiveControl,
  upskiiLiveLeaderboard,
} from '@tuturuuu/realtime/meet/upskii-live-schema';
import { z } from 'zod';
import { getInternalApiClient, InternalApiError } from './client';

export const UPSKII_NATIVE_PATH = '/api/v1/integrations/upskii/meet';
export const UPSKII_NATIVE_REQUEST_LIMIT = 96 * 1024;
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u);
const answerText = z.string().max(2000);

const answer = z.union([answerText, z.array(id).max(20), z.number().finite()]);

const unique = (values: string[]) => new Set(values).size === values.length;
const submissionAnswers = z
  .array(z.strictObject({ questionId: id, value: answer }))
  .max(100)
  .refine(
    (answers) =>
      unique(answers.map(({ questionId }) => questionId)) &&
      answers.every(({ value }) => !Array.isArray(value) || unique(value))
  );

export const upskiiNativeAction = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('state') }),
  z.strictObject({ action: z.literal('join') }),
  z.strictObject({ action: z.literal('start') }),
  z.strictObject({ action: z.literal('approve'), requestId: id }),
  z.strictObject({
    action: z.literal('submit'),
    attemptId: id,
    answers: submissionAnswers,
    leaderboardOptIn: z.literal(true).optional(),
  }),
  ...upskiiLiveControl.options,
]);

export const upskiiNativeRequest = z
  .strictObject({
    meetingId: z.uuid(),
    presentationKey: z.string().min(1).max(192),
    operation: upskiiNativeAction,
    live: z.literal(true).optional(),
    guest: z.literal(true).optional(),
  })
  .refine(
    ({ live, guest, operation }) =>
      live ||
      (!guest &&
        !operation.action.startsWith('live_') &&
        !(operation.action === 'submit' && operation.leaderboardOptIn))
  );

const choice = z.object({ id, label: z.string().min(1).max(500) });
const prompt = { id, prompt: z.string().min(1).max(4000) };
const question = z.discriminatedUnion('kind', [
  z.object({
    ...prompt,
    kind: z.enum(['choice', 'multiple']),
    choices: z.array(choice).min(2).max(20),
  }),
  z.object({ ...prompt, kind: z.enum(['short', 'long']) }),
  z.object({
    ...prompt,
    kind: z.literal('number'),
    min: z.number().finite(),
    max: z.number().finite(),
    step: z.number().positive().finite(),
  }),
]);

const content = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('lesson'),
    sections: z
      .array(
        z.object({
          title: z.string().max(200),
          markdown: z.string().max(12000),
        })
      )
      .min(1)
      .max(50),
  }),
  z.object({
    kind: z.enum([
      'link_required',
      'early_access',
      'submission_received',
      'not_member',
      'pending',
      'unavailable',
    ]),
  }),
  z.object({
    kind: z.literal('assessment'),
    attempt: z.discriminatedUnion('status', [
      z.object({ status: z.enum(['ready', 'unavailable']) }),
      z.object({
        status: z.literal('in_progress'),
        id,
        deadlineAt: z.iso.datetime({ offset: true }).nullable(),
        questions: z.array(question).min(1).max(100),
        answers: z.record(id, answer).optional(),
      }),
      z.object({
        status: z.literal('submitted'),
        id,
        score: z.number().finite().nullable(),
        maxScore: z.number().finite().nullable(),
      }),
    ]),
  }),
]);

export const upskiiNativeState = z.object({
  content,
  liveQuestionIndex: z.number().int().min(0).max(99).optional(),
  leaderboard: upskiiLiveLeaderboard.optional(),
  allowedActions: z
    .array(z.enum(['join', 'start', 'submit', 'approve']))
    .max(4)
    .optional(),
  requests: z
    .array(
      z.object({
        id,
        displayName: z.string().trim().min(1).max(120),
      })
    )
    .max(50)
    .default([]),
});

export type UpskiiNativeState = z.output<typeof upskiiNativeState>;
export type UpskiiNativeAction = z.infer<typeof upskiiNativeAction>;
export type UpskiiNativeAnswer = z.infer<typeof answer>;
export type UpskiiNativeQuestion = z.infer<typeof question>;

/** These refusals confirm that the request did not commit a submission. */
export function isUpskiiSubmitRefusal(error: unknown) {
  return (
    error instanceof InternalApiError &&
    [400, 401, 403, 404, 409, 413, 429].includes(error.status)
  );
}

export async function requestUpskiiNative(
  input: z.infer<typeof upskiiNativeRequest>,
  signal?: AbortSignal
) {
  const result = await getInternalApiClient().json<unknown>(
    UPSKII_NATIVE_PATH,
    {
      method: 'POST',
      cache: 'no-store',
      retrySafe: false,
      signal,
      body: JSON.stringify(input),
      headers: { 'Content-Type': 'application/json' },
    }
  );
  return upskiiNativeState.parse(result);
}
