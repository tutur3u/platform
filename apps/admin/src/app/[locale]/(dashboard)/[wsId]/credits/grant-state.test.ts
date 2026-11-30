import { describe, expect, it } from 'vitest';
import {
  canSubmitGrant,
  type GrantFormState,
  grantFormReducer,
  initialGrantState,
} from './grant-state';

describe('grantFormReducer', () => {
  it('walks review -> submit -> granted', () => {
    let state: GrantFormState = initialGrantState;
    state = grantFormReducer(state, { type: 'review' });
    expect(state).toEqual({ kind: 'confirming' });
    state = grantFormReducer(state, { type: 'submit' });
    expect(state).toEqual({ kind: 'submitting' });
    state = grantFormReducer(state, {
      type: 'granted',
      amount: 5,
      replayed: false,
    });
    expect(state).toEqual({ kind: 'granted', amount: 5, replayed: false });
  });

  it('cannot submit without the confirmation step', () => {
    expect(grantFormReducer(initialGrantState, { type: 'submit' })).toBe(
      initialGrantState
    );
  });

  it('ignores edits, reviews and stale results while submitting', () => {
    const submitting: GrantFormState = { kind: 'submitting' };
    expect(grantFormReducer(submitting, { type: 'edit' })).toBe(submitting);
    expect(grantFormReducer(submitting, { type: 'review' })).toBe(submitting);
    const editing: GrantFormState = { kind: 'editing' };
    expect(
      grantFormReducer(editing, { type: 'failed', code: 'conflict' })
    ).toBe(editing);
  });

  it('returns to editing after an error is edited', () => {
    const failed = grantFormReducer(
      { kind: 'submitting' },
      { type: 'failed', code: 'over_cap' }
    );
    expect(failed).toEqual({ kind: 'error', code: 'over_cap' });
    expect(grantFormReducer(failed, { type: 'edit' })).toEqual({
      kind: 'editing',
    });
  });
});

describe('canSubmitGrant', () => {
  const ready = {
    amountValid: true,
    reasonValid: true,
    blocked: false,
    large: false,
    amount: '25',
    typed: '',
  };

  it('admits a valid grant', () => {
    expect(canSubmitGrant(ready)).toBe(true);
  });

  it('refuses at the final step once the target is blocked', () => {
    // e.g. the URL gained ?member= on a paid workspace after review opened.
    expect(canSubmitGrant({ ...ready, blocked: true })).toBe(false);
  });

  it('needs the typed amount for large grants', () => {
    const large = { ...ready, large: true, amount: '50000' };
    expect(canSubmitGrant({ ...large, typed: '5000' })).toBe(false);
    expect(canSubmitGrant({ ...large, typed: ' 50000 ' })).toBe(true);
  });

  it('refuses invalid amounts or reasons', () => {
    expect(canSubmitGrant({ ...ready, amountValid: false })).toBe(false);
    expect(canSubmitGrant({ ...ready, reasonValid: false })).toBe(false);
  });
});
