import { z } from 'zod';
import { digest } from './attempt';
import { DESKTOP_SIGN_IN_ORIGIN } from './config';

const MAX_BODY_BYTES = 4096;
const pageValues = z.strictObject({ attempt: digest });
const approveValues = z.discriminatedUnion('action', [
  z.strictObject({
    attempt: digest,
    action: z.enum(['continue', 'again']),
    approval: z.string().min(1).max(1024),
  }),
  // Whoever knows the attempt may end it, signed in or not.
  z.strictObject({ attempt: digest, action: z.literal('cancel') }),
]);

/** Every value once; null when a name repeats. */
function singleValues(params: URLSearchParams) {
  const entries = [...params];
  const values = Object.fromEntries(entries);
  return Object.keys(values).length === entries.length ? values : null;
}

export function readPageValues(params: URLSearchParams) {
  return pageValues.safeParse(singleValues(params)).data ?? null;
}

/**
 * What only the app sends. A page always names its origin, or its cookies, and
 * its browser says which site it is from. For the app Chromium says `none`.
 */
export function isAppCall(request: Request, path: string) {
  return (
    request.method === 'POST' &&
    request.url === DESKTOP_SIGN_IN_ORIGIN + path &&
    !['authorization', 'cookie', 'origin'].some((name) =>
      request.headers.has(name)
    ) &&
    (request.headers.get('sec-fetch-site') ?? 'none') === 'none' &&
    hasMediaType(request, 'application/json')
  );
}

function hasMediaType(request: Request, expected: string) {
  const type = request.headers.get('content-type')?.split(';', 1)[0];
  return type?.trim().toLowerCase() === expected;
}

/** The body as text, or null as soon as it is larger than the limit. */
export async function readSmallBody(request: Request, limit = MAX_BODY_BYTES) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

export async function readApproveValues(request: Request) {
  if (!hasMediaType(request, 'application/x-www-form-urlencoded')) return null;
  const body = await readSmallBody(request);
  if (body === null) return null;
  return (
    approveValues.safeParse(singleValues(new URLSearchParams(body))).data ??
    null
  );
}

/** A page the person opened, not one loaded ahead, framed or fetched. */
export function isPageOpen(headers: Headers) {
  return (
    !headers.has('authorization') &&
    !headers.has('purpose') &&
    !headers.has('sec-purpose') &&
    headers.get('sec-fetch-mode') === 'navigate' &&
    headers.get('sec-fetch-dest') === 'document'
  );
}

/** A form sent by our own page as a normal navigation. Missing means no. */
export function isOwnFormPress(headers: Headers) {
  return (
    isPageOpen(headers) &&
    headers.get('origin') === DESKTOP_SIGN_IN_ORIGIN &&
    headers.get('sec-fetch-site') === 'same-origin'
  );
}
