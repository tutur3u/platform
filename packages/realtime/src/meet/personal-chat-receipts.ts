import { z } from 'zod';
import {
  type PersonalChatFinalization,
  personalChatFinalizationSchema,
} from './personal-chat-finalization';

export const personalChatReceiptCommand = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('personal.begin'),
    id: z.uuid(),
    startedAt: z.number().int(),
    fingerprint: z.string().length(64),
  }),
  z.object({
    action: z.literal('personal.release'),
    id: z.uuid(),
    fingerprint: z.string().length(64),
  }),
  z.strictObject({
    action: z.literal('personal.stage'),
    id: z.uuid(),
    fingerprint: z.string().length(64),
    finalization: personalChatFinalizationSchema,
  }),
  z.object({
    action: z.literal('personal.finish'),
    id: z.uuid(),
    text: z.string().max(16000).optional(),
  }),
]);
type Command = z.infer<typeof personalChatReceiptCommand>;

export function isPersonalChatReceiptCommand(input: {
  action: string;
}): input is Command {
  return (
    input.action === 'personal.begin' ||
    input.action === 'personal.stage' ||
    input.action === 'personal.release' ||
    input.action === 'personal.finish'
  );
}
type Receipt = {
  startedAt: number;
  claimedAt?: number;
  stagingClosed?: boolean;
  fingerprint: string;
  status: 'pending' | 'done' | 'failed';
  text?: string;
  finalization?: PersonalChatFinalization;
};
export type PersonalChatReceipts = Record<string, Record<string, Receipt>>;
export const PERSONAL_CHAT_RETRY_MS = 60 * 60_000;
export const PERSONAL_CHAT_STAGING_MS = 2 * 60_000;

export function nextPersonalChatReceiptExpiry(
  receipts: PersonalChatReceipts | undefined
) {
  let earliest = Infinity;
  for (const account of Object.values(receipts ?? {}))
    for (const receipt of Object.values(account))
      earliest = Math.min(earliest, receipt.startedAt + PERSONAL_CHAT_RETRY_MS);
  return Number.isFinite(earliest) ? earliest : undefined;
}

export function prunePersonalChatReceipts(
  current: PersonalChatReceipts | undefined,
  now: number
) {
  const expiry = nextPersonalChatReceiptExpiry(current);
  if (expiry === undefined || expiry > now) return current;
  const receipts: PersonalChatReceipts = {};
  for (const [account, entries] of Object.entries(current ?? {})) {
    const kept = Object.fromEntries(
      Object.entries(entries).filter(
        ([, r]) => r.startedAt + PERSONAL_CHAT_RETRY_MS > now
      )
    );
    if (Object.keys(kept).length) receipts[account] = kept;
  }
  return Object.keys(receipts).length ? receipts : undefined;
}

/** Requester-only retry receipts. Never emitted as room chat or admin context. */
export function personalChatReceipt(
  current: PersonalChatReceipts | undefined,
  accountId: string,
  input: Command,
  now = Date.now()
) {
  const receipts = { ...prunePersonalChatReceipts(current, now) };
  const own = receipts[accountId] ?? {};
  const existing = own[input.id];
  const result = (body: unknown, status?: number) => ({
    receipts,
    body,
    status,
  });
  if (input.action === 'personal.begin') {
    if (
      input.startedAt > now + 5000 ||
      input.startedAt + PERSONAL_CHAT_RETRY_MS <= now
    )
      return result({ error: 'Request retry window expired' }, 410);
    if (existing) {
      if (existing.fingerprint !== input.fingerprint)
        return result({ error: 'Request changed' }, 409);
      if (existing.status === 'failed')
        return result(
          {
            error: 'Request failed; start a new attempt',
            code: 'MIRA_PRIVATE_REQUEST_FAILED',
          },
          422
        );
      if (existing.status === 'pending' && existing.finalization)
        return result({ finalization: existing.finalization });
      if (existing.status === 'pending') {
        // Older snapshots have only the client-provided retry timestamp.
        // Give these records the full staging window from the first read.
        const claimedAt = existing.claimedAt ?? now;
        const stagingClosed =
          existing.stagingClosed || now >= claimedAt + PERSONAL_CHAT_STAGING_MS;
        if (existing.claimedAt === undefined || stagingClosed)
          receipts[accountId] = {
            ...own,
            [input.id]: { ...existing, claimedAt, stagingClosed },
          };
        if (stagingClosed) return result({ settleUnstaged: true });
      }
      return result(
        existing.status === 'done'
          ? { text: existing.text }
          : {
              error: 'Request already attempted',
              code: 'MIRA_PRIVATE_REQUEST_PENDING',
            },
        existing.status === 'done' ? undefined : 409
      );
    }
    if (Object.keys(own).length >= 40)
      return result({ error: 'Personal request limit reached' }, 429);
    receipts[accountId] = {
      ...own,
      [input.id]: {
        startedAt: input.startedAt,
        claimedAt: now,
        fingerprint: input.fingerprint,
        status: 'pending',
      },
    };
    return result({ started: true, supportsFinalization: true });
  }
  if (input.action === 'personal.stage') {
    if (
      !existing ||
      existing.status !== 'pending' ||
      existing.stagingClosed ||
      existing.fingerprint !== input.fingerprint
    )
      return result({ error: 'Request cannot be staged' }, 409);
    if (existing.finalization) {
      return JSON.stringify(existing.finalization) ===
        JSON.stringify(input.finalization)
        ? result({ ok: true })
        : result({ error: 'Request finalization changed' }, 409);
    }
    receipts[accountId] = {
      ...own,
      [input.id]: { ...existing, finalization: input.finalization },
    };
    return result({ ok: true });
  }
  if (input.action === 'personal.release') {
    if (!existing) return result({ ok: true });
    if (
      existing.status !== 'pending' ||
      existing.stagingClosed ||
      existing.finalization ||
      existing.fingerprint !== input.fingerprint
    )
      return result({ error: 'Request cannot be released' }, 409);
    const next = { ...own };
    delete next[input.id];
    receipts[accountId] = next;
    return result({ ok: true });
  }
  if (!existing) return result({ error: 'Request unavailable' }, 409);
  if (existing.status !== 'pending') return result({ ok: true });
  if (existing.stagingClosed && input.text !== undefined)
    return result({ error: 'Request staging closed' }, 409);
  if (
    existing.finalization &&
    input.text !== undefined &&
    (existing.finalization.status !== 'succeeded' ||
      existing.finalization.answer !== input.text)
  )
    return result({ error: 'Request answer changed' }, 409);
  receipts[accountId] = {
    ...own,
    [input.id]: {
      startedAt: existing.startedAt,
      fingerprint: existing.fingerprint,
      status: input.text === undefined ? 'failed' : 'done',
      text: input.text,
    },
  };
  return result({ ok: true });
}
