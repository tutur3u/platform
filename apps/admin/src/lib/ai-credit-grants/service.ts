import { z } from 'zod';
import {
  type AiCreditGrantLimits,
  isUsableGrantLimits,
  toCanonicalCreditAmount,
} from './config';

export const AiCreditGrantInput = z
  .object({
    requestId: z.guid(),
    /** Null only for a grant that names a user-scoped balance. */
    wsId: z.guid().nullable(),
    /**
     * Prefer the decimal string as typed: it is checked before any binary
     * float conversion. Numbers are checked through their shortest form.
     */
    amount: z.union([z.string(), z.number()]).transform((value, ctx) => {
      const canonical = toCanonicalCreditAmount(value);
      if (canonical === null) {
        ctx.addIssue({ code: 'custom', message: 'amount_precision' });
        return z.NEVER;
      }
      return canonical;
    }),
    reason: z.string().trim().min(3).max(500),
    /**
     * FREE-tier workspaces: the member whose user-scoped balance receives the
     * grant. Members of paid workspaces spend from the workspace balance.
     */
    memberId: z.guid().optional(),
    confirmLarge: z.boolean().optional(),
  })
  .strict();
export type AiCreditGrantInput = z.input<typeof AiCreditGrantInput>;

export interface AiCreditGrantRecord {
  id: string;
  target_kind: 'workspace' | 'member' | 'balance';
  requested_ws_id: string | null;
  requested_user_id: string | null;
  requested_balance_id: string | null;
  ws_id: string | null;
  user_id: string | null;
  balance_id: string;
  transaction_id: string;
  amount: number;
  reason: string;
  granted_by: string;
  period_end: string;
  created_at: string;
  replayed?: boolean;
}

export type AiCreditGrantErrorCode =
  | 'invalid'
  | 'over_cap'
  | 'confirmation_required'
  | 'free_tier'
  | 'paid_member'
  | 'not_member'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'unavailable'
  | 'failed';

export type AiCreditGrantResult =
  | { status: 'granted'; grant: AiCreditGrantRecord; replayed: boolean }
  | { status: 'error'; code: AiCreditGrantErrorCode };

export interface PrivateRpcTransport {
  rpc<T>(
    name: string,
    args: Record<string, unknown>
  ): PromiseLike<{
    data: T | null;
    error: { code?: string; message?: string } | null;
  }>;
}

/** Error codes PostgREST and Postgres raise before the migration is applied. */
const MISSING_FUNCTION_CODES = new Set(['PGRST202', '42883', 'PGRST205']);

export function isMissingGrantSchema(code: string | undefined) {
  return code !== undefined && MISSING_FUNCTION_CODES.has(code);
}

function mapRpcError(code: string | undefined): AiCreditGrantErrorCode {
  if (isMissingGrantSchema(code)) return 'unavailable';
  switch (code) {
    case '42501':
      return 'forbidden';
    case 'P0002':
      return 'not_found';
    case '40001':
    case '23505':
      return 'conflict';
    case '55000':
      return 'free_tier';
    case '55006':
      return 'paid_member';
    case '23503':
      return 'not_member';
    case '22003':
      return 'over_cap';
    case '22023':
      return 'invalid';
    default:
      return 'failed';
  }
}

/** Validates amount against the configured cap and confirmation threshold. */
export function checkGrantLimits(
  amount: number,
  confirmLarge: boolean | undefined,
  limits: AiCreditGrantLimits
): AiCreditGrantErrorCode | null {
  if (!isUsableGrantLimits(limits)) return 'unavailable';
  if (!(amount > 0) || amount > limits.maxAmount) return 'over_cap';
  if (amount > limits.confirmAmount && confirmLarge !== true) {
    return 'confirmation_required';
  }
  return null;
}

/**
 * Adds AI credits to a workspace, or to a FREE-tier member's own balance, through private.grant_workspace_ai_credits,
 * which appends one 'bonus' ledger row, raises the period's bonus credits and
 * writes the audit row atomically. The request id makes retries idempotent.
 */
export async function grantWorkspaceAiCredits(options: {
  transport: PrivateRpcTransport;
  actorId: string;
  input: unknown;
  limits: AiCreditGrantLimits;
  balanceId?: string;
}): Promise<AiCreditGrantResult> {
  const parsed = AiCreditGrantInput.safeParse(options.input);
  if (!parsed.success) return { status: 'error', code: 'invalid' };
  const input = parsed.data;
  if (input.wsId === null && !options.balanceId) {
    return { status: 'error', code: 'invalid' };
  }
  if (input.memberId && (input.wsId === null || options.balanceId)) {
    return { status: 'error', code: 'invalid' };
  }

  const limitError = checkGrantLimits(
    Number(input.amount),
    input.confirmLarge,
    options.limits
  );
  if (limitError) return { status: 'error', code: limitError };

  const { data, error } = await options.transport.rpc<AiCreditGrantRecord>(
    'grant_workspace_ai_credits',
    {
      p_actor_id: options.actorId,
      p_request_id: input.requestId,
      p_ws_id: input.wsId,
      // The exact decimal string: no binary-float rounding on the way in.
      p_amount: input.amount,
      p_reason: input.reason,
      p_max_amount: options.limits.maxAmount,
      p_balance_id: options.balanceId ?? null,
      p_user_id: input.memberId ?? null,
    }
  );

  if (error || !data) {
    if (error && !isMissingGrantSchema(error.code)) {
      console.error('AI credit grant failed', error.code, error.message);
    }
    return { status: 'error', code: mapRpcError(error?.code) };
  }

  return {
    status: 'granted',
    grant: { ...data, amount: Number(data.amount) },
    replayed: data.replayed === true,
  };
}

export type AiCreditGrantHistory =
  | { status: 'ready'; grants: AiCreditGrantRecord[] }
  | { status: 'unavailable' }
  | { status: 'error' };

export async function listWorkspaceAiCreditGrants(
  transport: PrivateRpcTransport,
  wsId: string | null,
  limit = 50
): Promise<AiCreditGrantHistory> {
  const { data, error } = await transport.rpc<AiCreditGrantRecord[]>(
    'list_workspace_ai_credit_grants',
    { p_ws_id: wsId, p_limit: limit }
  );
  if (error) {
    if (isMissingGrantSchema(error.code)) return { status: 'unavailable' };
    console.error('AI credit grant history failed', error.code);
    return { status: 'error' };
  }
  return {
    status: 'ready',
    grants: (data ?? []).map((grant) => ({
      ...grant,
      amount: Number(grant.amount),
    })),
  };
}

export interface CreditBalanceRow {
  total_allocated: number | string | null;
  bonus_credits: number | string | null;
  total_used: number | string | null;
}

/** Remaining credits as every reserve and settle function computes them. */
export function remainingCredits(balance: CreditBalanceRow) {
  return (
    Number(balance.total_allocated ?? 0) +
    Number(balance.bonus_credits ?? 0) -
    Number(balance.total_used ?? 0)
  );
}
