import { z } from 'zod';
import {
  PERSONAL_CHAT_STAGING_MS,
  type PersonalChatFinalization,
  personalChatFinalizationSchema,
} from './personal-chat-finalization';

const attemptSchema = z.number().int().min(0).max(3);
export const personalChatReceiptCommand = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('personal.begin'),
    streamed: z.literal(true).optional(),
    recoverPending: z.literal(true).optional(),
    id: z.uuid(),
    startedAt: z.number().int(),
    fingerprint: z.string().length(64),
  }),
  z.strictObject({
    action: z.literal('personal.reclaim'),
    id: z.uuid(),
    attempt: attemptSchema,
    fingerprint: z.string().length(64),
  }),
  z.object({
    action: z.literal('personal.release'),
    attempt: attemptSchema.optional(),
    id: z.uuid(),
    fingerprint: z.string().length(64),
  }),
  z.strictObject({
    action: z.literal('personal.stage'),
    attempt: attemptSchema.optional(),
    id: z.uuid(),
    fingerprint: z.string().length(64),
    finalization: personalChatFinalizationSchema,
  }),
  z.object({
    action: z.literal('personal.finish'),
    afterBillingFence: z.literal(true).optional(),
    attempt: attemptSchema.optional(),
    id: z.uuid(),
    text: z.string().max(16000).optional(),
    notices: z.array(z.literal('model_fallback_used')).max(1).optional(),
  }),
]);
type Command = z.infer<typeof personalChatReceiptCommand>;

export function isPersonalChatReceiptCommand(input: {
  action: string;
}): input is Command {
  return (
    input.action === 'personal.begin' ||
    input.action === 'personal.stage' ||
    input.action === 'personal.reclaim' ||
    input.action === 'personal.release' ||
    input.action === 'personal.finish'
  );
}
type Receipt = {
  startedAt: number;
  claimedAt?: number;
  retainUntil?: number;
  attempt?: number;
  streamed?: true;
  stagingClosed?: boolean;
  fingerprint: string;
  status: 'pending' | 'done' | 'failed' | 'released';
  text?: string;
  notices?: Array<'model_fallback_used'>;
  finalization?: PersonalChatFinalization;
};
export type PersonalChatReceipts = Record<string, Record<string, Receipt>>;
export const PERSONAL_CHAT_RETRY_MS = 60 * 60_000;
export { PERSONAL_CHAT_STAGING_MS } from './personal-chat-finalization';

export function nextPersonalChatReceiptExpiry(
  receipts: PersonalChatReceipts | undefined
) {
  let earliest = Infinity;
  for (const account of Object.values(receipts ?? {}))
    for (const receipt of Object.values(account))
      earliest = Math.min(
        earliest,
        // Locate the old alarm index until the row receives a server deadline.
        receipt.retainUntil ?? receipt.startedAt + PERSONAL_CHAT_RETRY_MS
      );
  return Number.isFinite(earliest) ? earliest : undefined;
}

export function prunePersonalChatReceipts(
  current: PersonalChatReceipts | undefined,
  now: number
) {
  const expiry = nextPersonalChatReceiptExpiry(current);
  if (expiry === undefined) return current;
  const receipts: PersonalChatReceipts = {};
  for (const [account, entries] of Object.entries(current ?? {})) {
    const kept: Record<string, Receipt> = {};
    for (const [id, receipt] of Object.entries(entries)) {
      const retainUntil =
        receipt.retainUntil ??
        (receipt.status === 'pending' && !receipt.finalization
          ? (receipt.claimedAt ?? now)
          : now) + PERSONAL_CHAT_RETRY_MS;
      if (retainUntil > now)
        kept[id] = receipt.retainUntil ? receipt : { ...receipt, retainUntil };
    }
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
  const attempt = existing?.attempt ?? 0;
  const attemptField = attempt ? { attempt } : {};
  const result = (body: unknown, status?: number) => ({
    receipts,
    body,
    status,
  });
  if (input.action === 'personal.begin') {
    if (existing) {
      if (existing.fingerprint !== input.fingerprint)
        return result({ error: 'Request changed' }, 409);
      if (existing.status === 'released') {
        receipts[accountId] = {
          ...own,
          [input.id]: {
            ...existing,
            claimedAt: now,
            retainUntil: now + PERSONAL_CHAT_RETRY_MS,
            status: 'pending',
          },
        };
        return result({
          started: true,
          supportsFinalization: true,
          ...attemptField,
        });
      }
      if (existing.status === 'failed')
        return result(
          {
            error: 'Request failed; start a new attempt',
            code: 'MIRA_PRIVATE_REQUEST_FAILED',
          },
          422
        );
      if (existing.status === 'pending') {
        const finalization = existing.finalization;
        if (
          finalization &&
          !(
            finalization.status === 'failed' &&
            finalization.actualCredits === 0 &&
            finalization.candidate?.canFallback
          )
        )
          return result({ finalization, ...attemptField });
        // Older snapshots have only the client-provided retry timestamp.
        // Give these records the full staging window from the first read.
        const claimedAt = existing.claimedAt ?? now;
        const stagingClosed =
          existing.stagingClosed || now >= claimedAt + PERSONAL_CHAT_STAGING_MS;
        if (
          existing.claimedAt === undefined ||
          (existing.streamed && stagingClosed)
        )
          receipts[accountId] = {
            ...own,
            [input.id]: {
              ...existing,
              claimedAt,
              stagingClosed: existing.streamed ? stagingClosed : false,
            },
          };
        if (stagingClosed)
          return result({ settleUnstaged: true, ...attemptField });
        if (finalization) return result({ finalization, ...attemptField });
        if (input.recoverPending || attempt)
          return result({ pending: true, ...attemptField });
      }
      return result(
        existing.status === 'done'
          ? {
              text: existing.text,
              ...attemptField,
              ...(existing.notices ? { notices: existing.notices } : {}),
            }
          : {
              error: 'Request already attempted',
              code: 'MIRA_PRIVATE_REQUEST_PENDING',
            },
        existing.status === 'done' ? undefined : 409
      );
    }
    if (
      input.startedAt > now + 5000 ||
      input.startedAt + PERSONAL_CHAT_RETRY_MS <= now
    )
      return result({ error: 'Request retry window expired' }, 410);
    if (Object.keys(own).length >= 40)
      return result({ error: 'Personal request limit reached' }, 429);
    receipts[accountId] = {
      ...own,
      [input.id]: {
        startedAt: input.startedAt,
        claimedAt: now,
        retainUntil: now + PERSONAL_CHAT_RETRY_MS,
        ...(input.streamed ? { streamed: true } : {}),
        fingerprint: input.fingerprint,
        status: 'pending',
      },
    };
    return result({ started: true, supportsFinalization: true });
  }
  // The server fences the old billing key before requesting an attempt rotation.
  if (input.action === 'personal.reclaim') {
    if (
      !existing ||
      existing.status !== 'pending' ||
      now < (existing.claimedAt ?? now) + PERSONAL_CHAT_STAGING_MS ||
      existing.finalization ||
      existing.fingerprint !== input.fingerprint ||
      input.attempt !== attempt ||
      attempt >= 3
    )
      return result({ error: 'Request cannot be reclaimed' }, 409);
    receipts[accountId] = {
      ...own,
      [input.id]: {
        ...existing,
        attempt: attempt + 1,
        claimedAt: now,
        retainUntil: now + PERSONAL_CHAT_RETRY_MS,
        stagingClosed: false,
      },
    };
    return result({
      started: true,
      supportsFinalization: true,
      attempt: attempt + 1,
    });
  }
  if ((input.attempt ?? 0) !== attempt)
    return result({ error: 'Request attempt changed' }, 409);
  if (input.action === 'personal.stage') {
    if (
      !existing ||
      existing.status !== 'pending' ||
      existing.stagingClosed ||
      existing.fingerprint !== input.fingerprint
    )
      return result({ error: 'Request cannot be staged' }, 409);
    const earlier = existing.finalization;
    if (earlier) {
      if (JSON.stringify(earlier) === JSON.stringify(input.finalization))
        return result({ ok: true });
      if (
        earlier.status !== 'failed' ||
        earlier.actualCredits !== 0 ||
        earlier.candidate?.index !== 0 ||
        !earlier.candidate.canFallback ||
        input.finalization.candidate?.index !== 1 ||
        input.finalization.candidate.payerWorkspaceId !==
          earlier.candidate.payerWorkspaceId
      )
        return result({ error: 'Request finalization changed' }, 409);
    }
    receipts[accountId] = {
      ...own,
      [input.id]: {
        ...existing,
        retainUntil: now + PERSONAL_CHAT_RETRY_MS,
        finalization: input.finalization,
      },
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
    if (attempt)
      next[input.id] = { ...existing, claimedAt: now, status: 'released' };
    else delete next[input.id];
    receipts[accountId] = next;
    return result({ ok: true });
  }
  if (!existing) return result({ error: 'Request unavailable' }, 409);
  if (existing.status === 'done')
    return result({
      ok: true,
      text: existing.text,
      ...attemptField,
      ...(existing.notices ? { notices: existing.notices } : {}),
    });
  if (existing.status !== 'pending') return result({ ok: true });
  if (
    input.text === undefined &&
    (existing.finalization?.status === 'succeeded' ||
      (existing.finalization?.candidate?.canFallback &&
        !input.afterBillingFence))
  )
    return result({ finalization: existing.finalization, ...attemptField });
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
      retainUntil: now + PERSONAL_CHAT_RETRY_MS,
      fingerprint: existing.fingerprint,
      ...attemptField,
      status: input.text === undefined ? 'failed' : 'done',
      text: input.text,
      ...(input.notices && input.text ? { notices: input.notices } : {}),
    },
  };
  return result({ ok: true });
}
