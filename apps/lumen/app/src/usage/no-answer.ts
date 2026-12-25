import { LumenError } from '../errors';
import type { UsageCharge } from './types';

/** What the requests for an answer cost. `null`: not known. */
export type Spent = Pick<UsageCharge, 'costUsd' | 'atLeast'>;

/** The model was asked and gave no answer, or none that is whole. Otherwise it is the same error. */
export class NoAnswer extends LumenError {
  readonly spent: Spent;
  constructor({ code, status, detail }: LumenError, { costUsd, atLeast }: Spent) {
    super(code, status, detail);
    this.spent = { costUsd, ...(atLeast ? { atLeast } : {}) };
  }
}

/** Nothing came, the reply was used up on thinking, a filter broke it off, it took too long, or the provider failed. */
const NONE = new Set(['generation_empty', 'file_sent_most', 'model_output_limit', 'provider_filtered', 'provider_timeout', 'provider_error']);
/** An error that says there is no answer, with what the requests before it cost. Every other error stays as it is, at once. */
export async function noAnswer(error: unknown, cost: () => Promise<Spent | undefined>): Promise<unknown> {
  if (!(error instanceof LumenError) || !NONE.has(error.code)) return error;
  const spent = await cost();
  return spent ? new NoAnswer(error, spent) : error;
}
