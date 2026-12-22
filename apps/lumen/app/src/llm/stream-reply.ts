import { extractJson, normaliseRecords } from './json-reply';

export function replyRecords(text: string): unknown[] {
  const reply = normaliseRecords(extractJson(text)) as { records?: unknown } | null | undefined;
  return Array.isArray(reply?.records) ? reply.records : [];
}

/** The endpoint explicitly declined this request format before producing a completion. */
export const streamingUnsupported = (status: number) => status === 405 || status === 415 || status === 501;
