import { expect, it } from 'vitest';
import {
  PERSONAL_CHAT_STAGING_MS,
  type PersonalChatReceipts,
  personalChatReceipt,
} from './personal-chat-receipts';

const receiptId = (index: number) =>
  `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`;
const command = {
  action: 'personal.begin' as const,
  id: '11111111-1111-4111-8111-111111111111',
  startedAt: 1000,
  fingerprint: 'a'.repeat(64),
};
it('releases a confirmed unwritten pending request so its id and capacity can be reused', () => {
  let receipts: PersonalChatReceipts | undefined;
  for (let i = 0; i < 40; i++)
    receipts = personalChatReceipt(
      receipts,
      'actor',
      { ...command, id: receiptId(i) },
      1000
    ).receipts;
  expect(personalChatReceipt(receipts, 'actor', command, 1000).status).toBe(
    429
  );
  const released = personalChatReceipt(
    receipts,
    'actor',
    {
      action: 'personal.release',
      id: receiptId(0),
      fingerprint: command.fingerprint,
    },
    1000
  );
  expect(Object.keys(released.receipts.actor!)).toHaveLength(39);
  expect(
    personalChatReceipt(
      released.receipts,
      'actor',
      { ...command, id: receiptId(0) },
      1000
    ).body
  ).toEqual({ started: true, supportsFinalization: true });
});
it('rejects release with another fingerprint and preserves completed receipts', () => {
  const started = personalChatReceipt(undefined, 'actor', command, 1000);
  const release = {
    action: 'personal.release' as const,
    id: command.id,
    fingerprint: command.fingerprint,
  };
  expect(
    personalChatReceipt(
      started.receipts,
      'actor',
      { ...release, fingerprint: 'b'.repeat(64) },
      1000
    ).status
  ).toBe(409);
  expect(
    personalChatReceipt(started.receipts, 'other', release, 1000).receipts.actor
  ).toEqual(started.receipts.actor);
  const finished = personalChatReceipt(
    started.receipts,
    'actor',
    { action: 'personal.finish', id: command.id, text: 'saved' },
    1000
  );
  expect(
    personalChatReceipt(finished.receipts, 'actor', release, 1000).status
  ).toBe(409);
  expect(
    personalChatReceipt(finished.receipts, 'actor', command, 1000).body
  ).toEqual({ text: 'saved' });
});

it('stages an immutable answer with the requester’s fingerprint and keeps it recoverable', () => {
  const started = personalChatReceipt(undefined, 'actor', command, 1000);
  const stage = {
    action: 'personal.stage' as const,
    id: command.id,
    fingerprint: command.fingerprint,
    finalization: {
      status: 'succeeded' as const,
      runId: receiptId(1),
      answer: 'private',
      actualCredits: 12,
      usageSource: 'provider' as const,
    },
  };

  expect(
    personalChatReceipt(started.receipts, 'other', stage, 1000).status
  ).toBe(409);
  const stored = personalChatReceipt(started.receipts, 'actor', stage, 1000);
  expect(stored.body).toEqual({ ok: true });
  expect(
    personalChatReceipt(stored.receipts, 'actor', stage, 1000).body
  ).toEqual({ ok: true });
  expect(
    personalChatReceipt(
      stored.receipts,
      'actor',
      {
        ...stage,
        finalization: { ...stage.finalization, answer: 'changed' },
      },
      1000
    ).status
  ).toBe(409);
  expect(
    personalChatReceipt(
      stored.receipts,
      'actor',
      {
        ...command,
        fingerprint: 'b'.repeat(64),
      },
      1000
    ).status
  ).toBe(409);
  expect(
    personalChatReceipt(stored.receipts, 'other', command, 1000).body
  ).toEqual({ started: true, supportsFinalization: true });
  expect(
    personalChatReceipt(stored.receipts, 'actor', command, 1000).body
  ).toEqual({ finalization: stage.finalization });
  expect(
    personalChatReceipt(
      stored.receipts,
      'actor',
      {
        action: 'personal.release',
        id: command.id,
        fingerprint: command.fingerprint,
      },
      1000
    ).status
  ).toBe(409);
  const finished = personalChatReceipt(
    stored.receipts,
    'actor',
    {
      action: 'personal.finish',
      id: command.id,
      text: stage.finalization.answer,
    },
    1000
  );
  expect(finished.receipts.actor?.[command.id]?.finalization).toBeUndefined();
  expect(
    personalChatReceipt(finished.receipts, 'actor', command, 1000).body
  ).toEqual({ text: 'private' });
});

it('seals an unstaged receipt after the server staging window before asking for a refund', () => {
  const claimedAt = 20_000;
  const started = personalChatReceipt(
    undefined,
    'actor',
    { ...command, streamed: true },
    claimedAt
  );
  const recoverAt = claimedAt + PERSONAL_CHAT_STAGING_MS;
  expect(
    personalChatReceipt(started.receipts, 'actor', command, recoverAt - 1)
      .status
  ).toBe(409);
  const recovering = personalChatReceipt(
    started.receipts,
    'actor',
    command,
    recoverAt
  );
  expect(recovering.body).toEqual({ settleUnstaged: true });
  expect(
    personalChatReceipt(
      recovering.receipts,
      'actor',
      {
        action: 'personal.stage',
        id: command.id,
        fingerprint: command.fingerprint,
        finalization: {
          status: 'succeeded',
          runId: receiptId(1),
          answer: 'too late',
          actualCredits: 2,
          usageSource: 'provider',
        },
      },
      recoverAt
    ).status
  ).toBe(409);
  const finished = personalChatReceipt(
    recovering.receipts,
    'actor',
    { action: 'personal.finish', id: command.id },
    recoverAt
  );
  expect(
    personalChatReceipt(finished.receipts, 'actor', command, recoverAt).body
  ).toMatchObject({ code: 'MIRA_PRIVATE_REQUEST_FAILED' });
});

it('initializes a streamed receipt with missing claim time before permitting recovery', () => {
  const olderReceipt: PersonalChatReceipts = {
    actor: {
      [command.id]: {
        startedAt: command.startedAt,
        fingerprint: command.fingerprint,
        status: 'pending',
        streamed: true,
      },
    },
  };
  const now = command.startedAt + PERSONAL_CHAT_STAGING_MS;
  const initial = personalChatReceipt(olderReceipt, 'actor', command, now);
  expect(initial.status).toBe(409);
  expect(
    personalChatReceipt(
      initial.receipts,
      'actor',
      command,
      now + PERSONAL_CHAT_STAGING_MS
    ).body
  ).toEqual({ settleUnstaged: true });
});

it('does not change a JSON claim into a streamed claim when a retry changes transport', () => {
  const initial = personalChatReceipt(undefined, 'actor', command, 1000);
  const late = 1000 + PERSONAL_CHAT_STAGING_MS + 1;
  const retry = personalChatReceipt(
    initial.receipts,
    'actor',
    { ...command, streamed: true },
    late
  );
  expect(retry.body).toEqual({ settleUnstaged: true });
  expect(retry.receipts).toEqual(initial.receipts);
  const finished = personalChatReceipt(
    retry.receipts,
    'actor',
    { action: 'personal.finish', id: command.id, text: 'JSON answer' },
    late
  );
  expect(
    personalChatReceipt(finished.receipts, 'actor', command, late).body
  ).toEqual({ text: 'JSON answer' });
});

it('rotates a timed-out claim once and rejects a stale finish', () => {
  const started = personalChatReceipt(undefined, 'actor', command, 1000);
  const expired = 1000 + PERSONAL_CHAT_STAGING_MS;
  const reclaim = {
    action: 'personal.reclaim' as const,
    id: command.id,
    fingerprint: command.fingerprint,
    attempt: 0,
  };
  expect(
    personalChatReceipt(started.receipts, 'actor', reclaim, expired - 1).status
  ).toBe(409);
  const next = personalChatReceipt(started.receipts, 'actor', reclaim, expired);
  expect(next.body).toEqual({
    started: true,
    supportsFinalization: true,
    attempt: 1,
  });
  expect(
    personalChatReceipt(next.receipts, 'actor', reclaim, expired).status
  ).toBe(409);
  const finish = {
    action: 'personal.finish' as const,
    id: command.id,
    text: 'Answer',
  };
  expect(
    personalChatReceipt(next.receipts, 'actor', finish, expired).status
  ).toBe(409);
  const done = personalChatReceipt(
    next.receipts,
    'actor',
    { ...finish, attempt: 1 },
    expired
  );
  expect(
    personalChatReceipt(done.receipts, 'actor', command, expired).body
  ).toEqual({ text: 'Answer', attempt: 1 });
});

it('never replaces a broker fallback in progress or its staged paid answer with a failure', () => {
  const started = personalChatReceipt(undefined, 'actor', command, 1000);
  const stage = {
    action: 'personal.stage' as const,
    id: command.id,
    fingerprint: command.fingerprint,
  };
  const payerWorkspaceId = receiptId(12);
  const first = personalChatReceipt(
    started.receipts,
    'actor',
    {
      ...stage,
      finalization: {
        status: 'failed',
        runId: receiptId(13),
        actualCredits: 0,
        usageSource: 'observed_partial',
        candidate: { index: 0, payerWorkspaceId, canFallback: true },
      },
    },
    1001
  );
  const finishFailed = { action: 'personal.finish' as const, id: command.id };
  const overlap = personalChatReceipt(
    first.receipts,
    'actor',
    finishFailed,
    1002
  );
  expect(overlap.body).toMatchObject({
    finalization: { candidate: { index: 0, canFallback: true } },
  });
  const second = personalChatReceipt(
    overlap.receipts,
    'actor',
    {
      ...stage,
      finalization: {
        status: 'succeeded',
        runId: receiptId(14),
        actualCredits: 12,
        usageSource: 'provider',
        answer: 'paid fallback',
        candidate: { index: 1, payerWorkspaceId },
      },
    },
    1003
  );
  expect(second.body).toEqual({ ok: true });
  expect(
    personalChatReceipt(
      second.receipts,
      'actor',
      {
        ...finishFailed,
        afterBillingFence: true,
      },
      1004
    ).body
  ).toMatchObject({
    finalization: { status: 'succeeded', answer: 'paid fallback' },
  });
});
