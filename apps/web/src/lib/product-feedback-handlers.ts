import { createRequestContentViolationResponse } from '@tuturuuu/utils/request-emoji-limit';
import { z } from 'zod';
import { StaffReadError } from '@/app/api/v1/product-feedback/staff-access';
import {
  openStaffOperation,
  type StaffOperationContext,
} from '@/app/api/v1/product-feedback/staff-operation';
import {
  FeedbackContentError,
  FeedbackInputError,
  feedbackReceipt,
  normalizeFeedbackMedia,
  readFeedbackInput,
} from './product-feedback-input';

export const feedbackHeaders = {
  'Cache-Control': 'private, no-store',
  Vary: 'Authorization, Cookie',
};
/** Retry hint for a switched-off intake or image attachment. */
const FEEDBACK_DISABLED_RETRY_SECONDS = 300;

/** `code` overrides the status-derived code (e.g. the 503 switched-off codes). */
export function feedbackFailure(
  status: number,
  retryAfter?: number,
  code?: 'feedback_disabled' | 'feedback_media_disabled'
) {
  const codes: Record<number, string> = {
    400: 'feedback_invalid_submission',
    401: 'feedback_unauthorized',
    403: 'feedback_forbidden',
    404: 'feedback_not_found',
    409: 'feedback_conflict',
    413: 'feedback_media_too_large',
    429: 'feedback_rate_limited',
  };
  return Response.json(
    { error: { code: code ?? codes[status] ?? 'feedback_unavailable' } },
    {
      status,
      headers: {
        ...feedbackHeaders,
        ...(retryAfter ? { 'Retry-After': String(retryAfter) } : {}),
      },
    }
  );
}
const result = z.discriminatedUnion('status', [
  z
    .object({ status: z.literal('accepted'), receipt: feedbackReceipt })
    .strict(),
  z.object({ status: z.literal('conflict') }).strict(),
  z
    .object({
      status: z.literal('limited'),
      retryAfter: z.number().int().min(1).max(3600),
    })
    .strict(),
]);
export interface FeedbackSubmissionDependencies {
  actor(request: Request, operation: StaffOperationContext): Promise<string>;
  enabled(): boolean;
  mediaEnabled(): boolean;
  admit(actor: string): Promise<number | null>;
  submit(
    actor: string,
    input: {
      title: string;
      body: string;
      idempotencyKey: string;
      media?: string;
    },
    operation: StaffOperationContext
  ): Promise<unknown>;
}
export function createFeedbackSubmissionHandler(
  deps: FeedbackSubmissionDependencies
) {
  return async (request: Request) => {
    const operation = openStaffOperation(request, {
      durationMs: 15000,
      scope: 'feedback-intake-handler',
      provenance:
        'Authenticated feedback intake, bounded body and image, account rate limit and SQL 3s',
    });
    if (!operation) return feedbackFailure(503);
    return operation.run(
      operation.phase(async (op) => {
        try {
          const actor = await deps.actor(request, op);
          if (!deps.enabled())
            return feedbackFailure(
              503,
              FEEDBACK_DISABLED_RETRY_SECONDS,
              'feedback_disabled'
            );
          const origin = request.headers.get('origin');
          if (
            (origin !== null && origin !== new URL(request.url).origin) ||
            (!request.headers.has('authorization') && origin === null) ||
            request.headers.get('sec-fetch-site') === 'cross-site'
          )
            return feedbackFailure(403);
          if (
            request.headers.get('content-type')?.split(';')[0]?.trim() !==
            'application/json'
          )
            return feedbackFailure(400);
          op.check();
          const retryAfter = await deps.admit(actor);
          if (retryAfter !== null) return feedbackFailure(429, retryAfter);
          op.check();
          const input = await readFeedbackInput(request, op);
          if (input.media && !deps.mediaEnabled())
            return feedbackFailure(
              503,
              FEEDBACK_DISABLED_RETRY_SECONDS,
              'feedback_media_disabled'
            );
          const media = input.media
            ? await normalizeFeedbackMedia(input.media)
            : undefined;
          op.check();
          const stored = result.parse(
            await deps.submit(
              actor,
              {
                title: input.title,
                body: input.body,
                idempotencyKey: input.idempotencyKey,
                ...(media ? { media } : {}),
              },
              op
            )
          );
          if (stored.status === 'conflict') return feedbackFailure(409);
          if (stored.status === 'limited')
            return feedbackFailure(429, stored.retryAfter);
          return Response.json(stored.receipt, {
            status: 201,
            headers: feedbackHeaders,
          });
        } catch (error) {
          if (error instanceof FeedbackContentError) {
            // The proxy's 400 content-rejection body, with intake cache headers.
            const response = createRequestContentViolationResponse(
              error.violation
            );
            for (const [name, value] of Object.entries(feedbackHeaders))
              response.headers.set(name, value);
            return response;
          }
          return feedbackFailure(
            error instanceof FeedbackInputError ||
              error instanceof StaffReadError
              ? error.status
              : 503
          );
        }
      }),
      (response) => response,
      feedbackFailure
    );
  };
}
