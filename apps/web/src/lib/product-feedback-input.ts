import { Buffer } from 'node:buffer';
import {
  findRequestContentViolation,
  type RequestContentViolation,
} from '@tuturuuu/utils/request-emoji-limit';
import { z } from 'zod';
import type { StaffOperationContext } from '@/app/api/v1/product-feedback/staff-operation';
import { getImageTransformer, type ImageTransformer } from './image-transform';
import { FEEDBACK_REQUEST_BYTES } from './product-feedback-limits';

export class FeedbackInputError extends Error {
  constructor(readonly status: 400 | 413) {
    super('feedback_invalid_submission');
  }
}
/**
 * The proxy never reads feedback bodies, so the handler applies the proxy's
 * request-content rules (emoji, text-bomb, complexity) after its bounded read.
 */
export class FeedbackContentError extends Error {
  constructor(readonly violation: RequestContentViolation) {
    super('feedback_content_rejected');
  }
}
const text = (maximum: number) =>
  z
    .string()
    .transform((s) => s.trim())
    .refine((s) => [...s].length >= 1 && [...s].length <= maximum);
export const feedbackInput = z
  .object({
    title: text(160),
    body: text(8000),
    idempotencyKey: z.uuidv4(),
    turnstileToken: z.string().min(1).max(2048).optional(),
    media: z
      .object({
        contentType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
        data: z.string().min(4).max(2796204),
      })
      .strict()
      .optional(),
  })
  .strict();
export type FeedbackInput = z.infer<typeof feedbackInput>;
export const feedbackReceipt = z
  .object({ id: z.uuid(), createdAt: z.iso.datetime({ offset: true }) })
  .strict();
export const feedbackReceiptPage = z
  .object({
    items: z.array(
      z
        .object({
          id: z.uuid(),
          createdAt: z.iso.datetime({ offset: true }),
          title: z.string().min(1).max(160),
        })
        .strict()
    ),
    hasMore: z.boolean(),
  })
  .strict();
/** Keyset cursor `<createdAt>_<id>` of the last receipt on a page. */
export function parseFeedbackReceiptCursor(cursor: string) {
  const split = cursor.lastIndexOf('_');
  const createdAt = cursor.slice(0, split);
  const id = cursor.slice(split + 1);
  return split > 0 &&
    z.iso.datetime({ offset: true }).safeParse(createdAt).success &&
    z.uuid().safeParse(id).success
    ? { createdAt, id }
    : null;
}
export async function readFeedbackInput(
  request: Request,
  operation: StaffOperationContext
) {
  const maximum = FEEDBACK_REQUEST_BYTES;
  const length = request.headers.get('content-length');
  if (length && (!/^\d+$/.test(length) || Number(length) > maximum))
    throw new FeedbackInputError(413);
  if (!request.body) throw new FeedbackInputError(400);
  const reader = request.body.getReader();
  const stop = operation.onStop(() => reader.cancel().catch(() => {}));
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      operation.check();
      const { done, value } = await reader.read();
      operation.check();
      if (done) break;
      size += value.byteLength;
      if (size > maximum) throw new FeedbackInputError(413);
      chunks.push(value);
    }
    let payload: unknown;
    try {
      payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new FeedbackInputError(400);
    }
    // Same walker and options the proxy content step uses for JSON bodies.
    const violation = findRequestContentViolation(payload, 'body', {});
    if (violation) throw new FeedbackContentError(violation);
    try {
      return feedbackInput.parse(payload);
    } catch {
      throw new FeedbackInputError(400);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
    stop();
  }
}
export async function normalizeFeedbackMedia(
  media: NonNullable<FeedbackInput['media']>,
  transformer?: ImageTransformer
) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(media.data))
    throw new FeedbackInputError(400);
  const bytes = Buffer.from(media.data, 'base64');
  if (bytes.toString('base64') !== media.data || bytes.length > 2097152)
    throw new FeedbackInputError(413);
  const expected =
    media.contentType === 'image/png'
      ? 'png'
      : media.contentType === 'image/jpeg'
        ? 'jpeg'
        : 'webp';
  const signature =
    expected === 'png'
      ? bytes
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : expected === 'jpeg'
        ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
        : bytes.subarray(0, 4).toString() === 'RIFF' &&
          bytes.subarray(8, 12).toString() === 'WEBP';
  if (!signature) throw new FeedbackInputError(400);
  const image = (await getImageTransformer(transformer)).decode(bytes, {
    limitInputPixels: 10000000,
    failOn: 'warning',
  });
  try {
    const metadata = await image.metadata();
    if (metadata.format !== expected || (metadata.pages ?? 1) !== 1)
      throw new FeedbackInputError(400);
    const output = await image.webp({
      width: 1920,
      height: 1920,
      quality: 75,
      effort: 2,
    });
    if (output.length > 524288) throw new FeedbackInputError(413);
    return output.toString('base64');
  } catch (error) {
    if (error instanceof FeedbackInputError) throw error;
    throw new FeedbackInputError(400);
  } finally {
    image.destroy();
  }
}
