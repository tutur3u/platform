import { describe, expect, it } from 'vitest';
import {
  type BonusEvent,
  type BonusState,
  bonusReducer,
  bonusRequestBody,
  initialBonusState,
  editBonusAmount,
  newBonusAttempt,
  readBonusErrorCode,
} from './balance-bonus-request';

function ids() {
  let n = 0;
  return () => `id-${++n}`;
}

describe('balance bonus attempts', () => {
  it('keeps the request id across retries of the same amount', () => {
    const createId = ids();
    const attempt = editBonusAmount(
      newBonusAttempt('', createId),
      '25',
      createId
    );
    const retry = editBonusAmount(attempt, '25', createId);
    expect(retry).toBe(attempt);
    expect(bonusRequestBody('b-1', retry)).toEqual({
      balance_id: 'b-1',
      amount: '25',
      request_id: attempt.requestId,
    });
  });

  it('starts a new request when the amount changes', () => {
    const createId = ids();
    const first = editBonusAmount(
      newBonusAttempt('', createId),
      '25',
      createId
    );
    const changed = editBonusAmount(
      { ...first, confirming: true },
      '26',
      createId
    );
    expect(changed.requestId).not.toBe(first.requestId);
    expect(changed.confirming).toBe(false);
  });

  it('sends the confirmation with the same request id', () => {
    const attempt = { amount: '50000', requestId: 'id-7', confirming: true };
    expect(bonusRequestBody('b-1', attempt)).toEqual({
      balance_id: 'b-1',
      amount: '50000',
      request_id: 'id-7',
      confirm_large: true,
    });
  });

  it('reads the error code from the response body', async () => {
    expect(
      await readBonusErrorCode(
        Response.json({ code: 'confirmation_required' }, { status: 400 })
      )
    ).toBe('confirmation_required');
    expect(
      await readBonusErrorCode(new Response('not json', { status: 500 }))
    ).toBeNull();
  });
});

describe('tab-level bonus attempts', () => {
  function run(events: BonusEvent[], from: BonusState = initialBonusState) {
    const createId = ids();
    return events.reduce(
      (state, event) => bonusReducer(state, event, createId),
      from
    );
  }

  it('survives the row closing or unmounting and resumes on re-open', () => {
    const opened = run([
      { type: 'open', balanceId: 'b-1' },
      { type: 'edit', amount: '25' },
    ]);
    const requestId = opened.attempts['b-1']?.requestId;
    // A search, scope or page change unmounts the row; the state is above it.
    const reopened = bonusReducer(bonusReducer(opened, { type: 'close' }), {
      type: 'open',
      balanceId: 'b-1',
    });
    expect(reopened.active).toBe('b-1');
    expect(reopened.attempts['b-1']).toEqual({
      amount: '25',
      requestId,
      confirming: false,
    });
  });

  it('locks switching, closing and editing while a write is pending', () => {
    const pending = run([
      { type: 'open', balanceId: 'b-1' },
      { type: 'edit', amount: '25' },
      { type: 'submit' },
    ]);
    expect(pending.pending).toBe('b-1');
    for (const event of [
      { type: 'open', balanceId: 'b-2' },
      { type: 'close' },
      { type: 'edit', amount: '26' },
      { type: 'submit' },
    ] as BonusEvent[]) {
      expect(bonusReducer(pending, event)).toBe(pending);
    }
  });

  it('keeps the request id after an ambiguous failure so a retry replays', () => {
    const pending = run([
      { type: 'open', balanceId: 'b-1' },
      { type: 'edit', amount: '25' },
      { type: 'submit' },
    ]);
    const failed = bonusReducer(pending, { type: 'failed' });
    expect(failed.pending).toBeNull();
    expect(failed.attempts['b-1']?.requestId).toBe(
      pending.attempts['b-1']?.requestId
    );
  });

  it('asks for confirmation on the same request id', () => {
    const pending = run([
      { type: 'open', balanceId: 'b-1' },
      { type: 'edit', amount: '50000' },
      { type: 'submit' },
    ]);
    const confirming = bonusReducer(pending, {
      type: 'confirmation_required',
    });
    expect(confirming.pending).toBeNull();
    expect(confirming.attempts['b-1']).toMatchObject({
      confirming: true,
      requestId: pending.attempts['b-1']?.requestId,
    });
  });

  it('clears the attempt only after success', () => {
    const done = run([
      { type: 'open', balanceId: 'b-1' },
      { type: 'edit', amount: '25' },
      { type: 'submit' },
      { type: 'succeeded' },
    ]);
    expect(done).toEqual({ attempts: {}, active: null, pending: null });
  });
});
