import { DurableObject } from 'cloudflare:workers';
import type { JudgeEnv } from './environment';
import {
  type CaseInput,
  type CaseRun,
  checkLanguages,
  type JudgeJob,
  type JudgeLanguage,
  judgeCases,
  judgeReport,
} from './job';
import { withFreshMachine } from './machine';

const OWNER = 'owner';
const TEARDOWN_GRACE_MS = 5000;
const TEARDOWN_RETRY_MS = 60_000;

interface Owner {
  runId: string;
}

/** `clean`: the machine is confirmed gone and the slot can be used again. */
export type SlotOutcome<T> =
  | { kind: 'done'; value: T; clean: boolean }
  | { kind: 'fault'; clean: boolean }
  | { kind: 'stopped'; clean: boolean };

/**
 * Owns one machine for one job. The job itself lives only in this object's
 * memory; storage holds the run id so that a restarted object can destroy a
 * machine it no longer remembers.
 */
export class JudgeSlot extends DurableObject<JudgeEnv> {
  private running?: {
    runId: string;
    stop: AbortController;
    settled: Promise<void>;
  };

  judge(runId: string, job: JudgeJob, deadline: number) {
    return this.occupy<string>(runId, deadline, async (launch) =>
      judgeReport(await judgeCases(job, launch))
    );
  }

  check(runId: string, deadline: number) {
    return this.occupy<JudgeLanguage[]>(runId, deadline, checkLanguages);
  }

  private async occupy<T>(
    runId: string,
    deadline: number,
    work: (launch: (input: CaseInput) => Promise<CaseRun>) => Promise<T>
  ): Promise<SlotOutcome<T>> {
    const container = this.ctx.container;
    const claimed = await this.ctx.blockConcurrencyWhile(async () => {
      if (this.running || (await this.ctx.storage.get<Owner>(OWNER)))
        return false;
      if (!container || container.running) return false;
      await this.ctx.storage.transaction(async (tx) => {
        await tx.put(OWNER, { runId });
        await tx.setAlarm(deadline + TEARDOWN_GRACE_MS);
      });
      return true;
    });
    if (!claimed || !container) return { kind: 'fault', clean: false };
    const stop = new AbortController();
    const settled = Promise.withResolvers<void>();
    this.running = { runId, stop, settled: settled.promise };
    let result: { value: T } | undefined;
    const started = Date.now();
    try {
      result = {
        value: await withFreshMachine(container, deadline, stop.signal, work),
      };
    } catch {
      // Guest output and learner code never reach the logs.
      console.warn('Judge machine run failed');
    }
    let clean = false;
    try {
      clean = await this.discard(runId);
    } catch {
      console.warn('Judge machine teardown unconfirmed');
    }
    this.running = undefined;
    settled.resolve();
    console.info(
      JSON.stringify({
        event: 'judge.machine',
        machineMs: Date.now() - started,
        outcome: result ? 'done' : stop.signal.aborted ? 'stopped' : 'fault',
        clean,
      })
    );
    if (result) return { kind: 'done', value: result.value, clean };
    return { kind: stop.signal.aborted ? 'stopped' : 'fault', clean };
  }

  private async discard(runId: string): Promise<boolean> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const owner = await this.ctx.storage.get<Owner>(OWNER);
      // Only the run that owns the machine may end it.
      if (owner && owner.runId !== runId) return false;
      if (this.ctx.container?.running) await this.ctx.container.destroy();
      if (this.ctx.container?.running) return false;
      await this.ctx.storage.transaction(async (tx) => {
        await tx.delete(OWNER);
        await tx.deleteAlarm();
      });
      return true;
    });
  }

  /** Ends the run if it is still going. True once its machine is gone. */
  async stop(runId: string): Promise<boolean> {
    if (this.running?.runId === runId) {
      this.running.stop.abort();
      await this.running.settled;
    }
    return this.discard(runId);
  }

  async alarm() {
    const owner = await this.ctx.storage.get<Owner>(OWNER);
    if (!owner) return;
    let gone = false;
    try {
      gone = await this.stop(owner.runId);
    } catch {
      console.warn('Judge machine teardown unconfirmed');
    }
    if (!gone) await this.ctx.storage.setAlarm(Date.now() + TEARDOWN_RETRY_MS);
  }
}
