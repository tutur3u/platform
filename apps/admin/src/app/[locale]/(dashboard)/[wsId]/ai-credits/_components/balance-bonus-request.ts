/**
 * One bonus attempt from the balances tab. The request id is the
 * idempotency key: it stays the same across retries of an unchanged amount
 * and changes whenever the amount does.
 */
export interface BonusAttempt {
  amount: string;
  requestId: string;
  /** Set once the server asks for the large-amount confirmation. */
  confirming: boolean;
}

export function newBonusAttempt(
  amount = '',
  createId: () => string = () => crypto.randomUUID()
): BonusAttempt {
  return { amount, requestId: createId(), confirming: false };
}

/** A changed amount is a different grant, so it gets a new request id. */
export function editBonusAmount(
  attempt: BonusAttempt,
  amount: string,
  createId?: () => string
): BonusAttempt {
  return amount === attempt.amount
    ? attempt
    : newBonusAttempt(amount, createId);
}

export function bonusRequestBody(balanceId: string, attempt: BonusAttempt) {
  return {
    balance_id: balanceId,
    // Sent as typed: the server validates the decimal string itself.
    amount: attempt.amount.trim(),
    request_id: attempt.requestId,
    ...(attempt.confirming ? { confirm_large: true } : {}),
  };
}

/** The error code the balances POST returns, or null when absent. */
export async function readBonusErrorCode(response: Response) {
  const body: unknown = await response.json().catch(() => null);
  return body && typeof body === 'object' && 'code' in body
    ? String((body as { code: unknown }).code)
    : null;
}

/**
 * Bonus attempts for the whole balances tab, keyed by balance id. They live
 * above the rows, so a row unmounting (search, scope or page change) never
 * drops a request id, and re-opening a balance resumes its attempt. While a
 * write is pending nothing can switch, close or edit.
 */
export interface BonusState {
  attempts: Record<string, BonusAttempt>;
  active: string | null;
  pending: string | null;
}

export const initialBonusState: BonusState = {
  attempts: {},
  active: null,
  pending: null,
};

export type BonusEvent =
  | { type: 'open'; balanceId: string }
  | { type: 'close' }
  | { type: 'edit'; amount: string }
  | { type: 'submit' }
  | { type: 'confirmation_required' }
  | { type: 'failed' }
  | { type: 'succeeded' };

export function bonusReducer(
  state: BonusState,
  event: BonusEvent,
  createId?: () => string
): BonusState {
  const { attempts, active, pending } = state;
  switch (event.type) {
    case 'open':
      if (pending) return state;
      return {
        ...state,
        active: event.balanceId,
        attempts: attempts[event.balanceId]
          ? attempts
          : {
              ...attempts,
              [event.balanceId]: newBonusAttempt('', createId),
            },
      };
    case 'close':
      return pending ? state : { ...state, active: null };
    case 'edit': {
      const current = active ? attempts[active] : undefined;
      if (!active || !current || pending) return state;
      return {
        ...state,
        attempts: {
          ...attempts,
          [active]: editBonusAmount(current, event.amount, createId),
        },
      };
    }
    case 'submit':
      return !active || pending || !attempts[active]
        ? state
        : { ...state, pending: active };
    case 'confirmation_required': {
      const current = pending ? attempts[pending] : undefined;
      if (!pending || !current) return state;
      return {
        ...state,
        pending: null,
        attempts: { ...attempts, [pending]: { ...current, confirming: true } },
      };
    }
    case 'failed':
      // The attempt keeps its request id, so a retry replays.
      return pending ? { ...state, pending: null } : state;
    case 'succeeded': {
      if (!pending) return state;
      const { [pending]: _done, ...rest } = attempts;
      return {
        attempts: rest,
        active: active === pending ? null : active,
        pending: null,
      };
    }
    default: {
      const exhaustive: never = event;
      return exhaustive;
    }
  }
}
