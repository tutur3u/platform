import type { AiCreditGrantErrorCode } from '@/lib/ai-credit-grants/service';

export interface GrantDraft {
  amount: string;
  reason: string;
}

export type GrantFormState =
  | { kind: 'editing' }
  | { kind: 'confirming' }
  | { kind: 'submitting' }
  | { kind: 'error'; code: AiCreditGrantErrorCode }
  | { kind: 'granted'; amount: number; replayed: boolean };

export type GrantFormEvent =
  | { type: 'edit' }
  | { type: 'review' }
  | { type: 'cancel' }
  | { type: 'submit' }
  | { type: 'failed'; code: AiCreditGrantErrorCode }
  | { type: 'granted'; amount: number; replayed: boolean };

export const initialGrantState: GrantFormState = { kind: 'editing' };

/** Admits each event only from the states where it can happen. */
export function grantFormReducer(
  state: GrantFormState,
  event: GrantFormEvent
): GrantFormState {
  switch (event.type) {
    case 'edit':
      return state.kind === 'submitting' || state.kind === 'editing'
        ? state
        : { kind: 'editing' };
    case 'review':
      return state.kind === 'submitting' ? state : { kind: 'confirming' };
    case 'cancel':
      return state.kind === 'confirming' ? { kind: 'editing' } : state;
    case 'submit':
      return state.kind === 'confirming' ? { kind: 'submitting' } : state;
    case 'failed':
      return state.kind === 'submitting'
        ? { kind: 'error', code: event.code }
        : state;
    case 'granted':
      return state.kind === 'submitting'
        ? { kind: 'granted', amount: event.amount, replayed: event.replayed }
        : state;
    default: {
      const exhaustive: never = event;
      return exhaustive;
    }
  }
}

/**
 * Whether a grant may be sent. Checked when the review opens, on the final
 * confirm button and again inside submit, because the target (a member
 * conflict, a missing member, unusable limits) can change while the
 * confirmation is open.
 */
export function canSubmitGrant(check: {
  amountValid: boolean;
  reasonValid: boolean;
  blocked: boolean;
  large: boolean;
  amount: string;
  typed: string;
}) {
  if (!check.amountValid || !check.reasonValid || check.blocked) return false;
  return !check.large || check.typed.trim() === check.amount.trim();
}
