import { DurableObject } from 'cloudflare:workers';
import { createLedgerStore } from './ledger-store';
import type { Transaction } from './sql';
import type { Env } from './worker';

/** `ledger:production`: single-use QA run ids and the daily cap. */
export class SignerLedger extends DurableObject<Env> {
  private readonly store;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const transaction: Transaction = (run) => ctx.storage.transactionSync(run);
    this.store = createLedgerStore(ctx.storage.sql, transaction);
  }

  async admit(runId: string) {
    return this.store.admit(runId, Date.now());
  }
}

export const ledgerStub = (env: Env) =>
  env.SIGNER_LEDGER.get(env.SIGNER_LEDGER.idFromName('ledger:production'));
