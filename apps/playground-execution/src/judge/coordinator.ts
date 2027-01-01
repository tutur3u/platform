import { DurableObject } from 'cloudflare:workers';
import { type JudgeEnv, judgeSlot, WEB_ORIGIN } from './environment';
import { JUDGE_LANGUAGES, type JudgeJob, parseJudgeCommand } from './job';
import {
  JudgeLedger,
  type JudgeMode,
  type JudgeRow,
  parseJudgeCapacity,
  QUICK_CLEANUPS,
  type StartWarning,
} from './ledger';
import { machineAllowanceMs } from './machine';
import {
  type Delivery,
  type PolledJob,
  type Readiness,
  type RunnerApi,
  RunnerRejected,
  runnerApi,
} from './runner-api';
import type { SlotOutcome } from './slot';

const HEARTBEAT_MS = 25_000;
const BUSY_TICK_MS = 3000;
const IDLE_TICK_MS = 10_000;
const CLOSED_TICK_MS = 20_000;
const RECENT_MS = 10 * 60_000;
const REJECTED_WAIT_MS = 5 * 60_000;
const MAX_FAILURE_WAIT_MS = 60_000;
// A queued job's lease ends after 30 minutes, so a paused runner has nothing
// left to empty after that and stops even if Web never answered.
const PAUSE_LIMIT_MS = 35 * 60_000;
// Keeps enough of a run's own time to deliver what the machine found.
const DELIVERY_RESERVE_MS = 60_000;
const MAX_JOBS_PER_TICK = 20;
// After the quick attempts a stuck machine is asked to end this often.
const SLOW_CLEANUP_MS = 60_000;
const CHECK_LAUNCHES = JUDGE_LANGUAGES.length * 2;
const DELIVERY_WAITS_MS = [1000, 2000, 5000, 10_000, 30_000];

const REASONS: Record<Exclude<JudgeMode, 'ready'>, string> = {
  paused: 'Paused by an operator',
  unchecked: 'The sandbox check has not passed',
  daily_limit: 'The daily limit of machine starts is reached',
  monthly_limit: 'The monthly limit of machine starts is reached',
  blocked: 'No machine could be cleared for new work',
};

function logWarnings(warnings: StartWarning[]) {
  for (const warning of warnings)
    console.error(
      JSON.stringify({ event: 'judge.starts.warning', ...warning })
    );
}

/**
 * Speaks the runner protocol to Web and hands each job to a slot. Its storage
 * holds run ids, counters and times; the job itself stays in memory.
 */
export class JudgeCoordinator extends DurableObject<JudgeEnv> {
  protected readonly ledger: JudgeLedger;
  /** Runs this instance is working on. Any other unfinished row is a leftover. */
  private readonly live = new Map<string, number | null>();
  private api?: RunnerApi;
  private heartbeat = { key: '', at: 0 };
  private emptyPolls = 0;
  private failures = 0;
  private quietUntil = 0;
  private slowCleanupAt = 0;

  constructor(ctx: DurableObjectState, env: JudgeEnv) {
    super(ctx, env);
    this.ledger = new JudgeLedger(
      {
        query: (query, ...params) => ctx.storage.sql.exec(query, ...params),
        transaction: (callback) => ctx.storage.transactionSync(callback),
      },
      parseJudgeCapacity(env)
    );
  }

  protected openWebApi(): RunnerApi {
    return runnerApi(WEB_ORIGIN, this.env.JUDGE_RUNNER_TOKEN);
  }

  status() {
    const {
      changedAt: _changedAt,
      lastJobAt: _lastJobAt,
      ...status
    } = this.ledger.status(Date.now());
    return {
      ...status,
      active: this.ledger.unfinished().length,
    };
  }

  protected switchedOn() {
    return this.env.JUDGE_ENABLED === 'true';
  }

  /**
   * Applies the deployed switch and keeps the alarm loop alive. Once a paused
   * runner has nothing left to finish, waking it does nothing. Pausing ends
   * running machines; their jobs are reported as failed.
   */
  async wake() {
    const enabled = this.switchedOn();
    const changed = this.ledger.setEnabled(enabled, Date.now());
    if (changed) {
      this.failures = 0;
      this.quietUntil = 0;
      await this.ctx.storage.setAlarm(Date.now());
    } else if (enabled && (await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now());
    }
    if (changed && !enabled) {
      await Promise.allSettled(
        [...this.live].map(([runId, slot]) =>
          slot === null ? undefined : judgeSlot(this.env, slot).stop(runId)
        )
      );
    }
    return this.status();
  }

  async alarm() {
    const now = Date.now();
    const { mode, open, changedAt, lastJobAt } = this.ledger.status(now);
    const slowCleanup = now >= this.slowCleanupAt;
    if (slowCleanup) this.slowCleanupAt = now + SLOW_CLEANUP_MS;
    const owed = this.ledger
      .unfinished()
      .filter(({ attempts }) => slowCleanup || attempts < QUICK_CLEANUPS);
    const said = this.heartbeat.key === this.readiness(mode).key;
    if (
      mode === 'paused' &&
      !owed.length &&
      // A machine that will not end is still asked to, and still reported.
      !this.ledger.holdsMachine() &&
      // After the limit Web still hears the last state, unless it is away.
      (now - changedAt > PAUSE_LIMIT_MS
        ? said || this.failures > 0
        : !open && said)
    )
      return;
    // Set first, so that nothing below can end the loop by failing.
    await this.ctx.storage.setAlarm(
      now +
        (mode !== 'ready' && !open
          ? CLOSED_TICK_MS
          : now - lastJobAt < RECENT_MS || mode !== 'ready'
            ? BUSY_TICK_MS
            : IDLE_TICK_MS)
    );
    this.recover(owed, now);
    this.startCheck(now);
    if (now < this.quietUntil) return;
    try {
      await this.advertise();
      await this.takeJobs();
      this.failures = 0;
    } catch (error) {
      this.failures += 1;
      const rejected = error instanceof RunnerRejected;
      this.quietUntil =
        Date.now() +
        (rejected
          ? REJECTED_WAIT_MS
          : Math.min(1000 * 2 ** this.failures, MAX_FAILURE_WAIT_MS));
      if (rejected) console.error('Judge runner token not accepted');
      else console.warn('Judge runner exchange failed');
    }
  }

  /**
   * While work may still be queued, a runner that takes no new work stays
   * "ready" without any language: Web then queues nothing more for it, but
   * still hands over what is queued, which is failed without a machine.
   */
  private readiness(mode: JudgeMode): Readiness & { key: string } {
    const { languages, open, warnings, stuck, ...use } = this.ledger.status(
      Date.now()
    );
    const monthEnd = new Date(use.monthEndsAt).toISOString().slice(0, 10);
    const used = [
      warnings.day &&
        `${use.starts} of ${use.startsPerDay} daily machine starts used`,
      warnings.month &&
        `${use.startsThisMonth} of ${use.startsPerMonth} monthly machine starts used`,
    ];
    const state =
      mode === 'ready'
        ? used
        : mode === 'monthly_limit'
          ? [`${REASONS[mode]} until ${monthEnd}`]
          : [REASONS[mode]];
    const reason = [
      ...state,
      stuck > 0 && `Machines still running after 30 minutes: ${stuck}`,
    ]
      .filter(Boolean)
      .join('; ');
    const ready = mode === 'ready' || open;
    const offered = mode === 'ready' ? languages : [];
    return {
      ready,
      languages: offered,
      reason: reason || null,
      key: `${mode}:${ready}:${offered.join(',')}:${stuck}`,
    };
  }

  private async advertise() {
    const { mode } = this.ledger.status(Date.now());
    const { key, ...readiness } = this.readiness(mode);
    if (
      key === this.heartbeat.key &&
      Date.now() - this.heartbeat.at < HEARTBEAT_MS
    )
      return;
    // Stored before Web hears it: from here on jobs may be waiting.
    if (mode === 'ready') this.ledger.setOpen(true);
    await this.connection().heartbeat(readiness);
    if (key !== this.heartbeat.key) this.emptyPolls = 0;
    this.heartbeat = { key, at: Date.now() };
  }

  private connection() {
    this.api ??= this.openWebApi();
    return this.api;
  }

  private async takeJobs() {
    for (let taken = 0; taken < MAX_JOBS_PER_TICK; taken += 1) {
      const { mode, open } = this.ledger.status(Date.now());
      if (!open) return;
      if (mode === 'ready' && !this.ledger.hasFreeSlot()) return;
      const job = await this.connection().poll();
      if (!job) {
        this.emptyPolls += 1;
        // Two empty answers after Web heard the change: the queue is empty.
        const heard = this.heartbeat.key === this.readiness(mode).key;
        if (mode !== 'ready' && heard && this.emptyPolls >= 2)
          this.ledger.setOpen(false);
        return;
      }
      this.emptyPolls = 0;
      this.accept(job);
    }
  }

  private accept(polled: PolledJob) {
    const now = Date.now();
    const { mode, languages } = this.ledger.status(now);
    const job = parseJudgeCommand(polled.command);
    const expiresAt = now + polled.timeoutSeconds * 1000;
    const taken = this.ledger.take(
      polled.runId,
      mode === 'ready' && !!job && languages.includes(job.language),
      expiresAt,
      now
    );
    if (!taken) return;
    logWarnings(taken.warnings);
    this.work(polled.runId, taken.slot, () =>
      job && taken.slot !== null
        ? this.execute(polled.runId, taken.slot, job, expiresAt)
        : this.settle(polled.runId, expiresAt)
    );
  }

  /** Runs beside the alarm loop; the loop picks up whatever it leaves behind. */
  private work(runId: string, slot: number | null, task: () => Promise<void>) {
    if (this.live.has(runId)) return;
    this.live.set(runId, slot);
    this.ctx.waitUntil(
      task()
        .catch(() => console.warn('Judge run left for recovery'))
        .finally(() => this.live.delete(runId))
    );
  }

  private async execute(
    runId: string,
    slot: number,
    job: JudgeJob,
    expiresAt: number
  ) {
    const deadline = Math.min(
      Date.now() + machineAllowanceMs(job.cases.length),
      expiresAt - DELIVERY_RESERVE_MS
    );
    const outcome = await this.occupy(runId, () =>
      judgeSlot(this.env, slot).judge(runId, job, deadline)
    );
    if (outcome.kind === 'fault') this.ledger.jobFaulted(Date.now());
    await this.settle(
      runId,
      expiresAt,
      outcome.kind === 'done' ? outcome.value : undefined
    );
  }

  private async occupy<T>(
    runId: string,
    call: () => Promise<SlotOutcome<T>>
  ): Promise<SlotOutcome<T>> {
    let outcome: SlotOutcome<T>;
    try {
      outcome = await call();
    } catch {
      outcome = { kind: 'fault', clean: false };
    }
    // An unconfirmed teardown keeps the slot taken until recovery clears it.
    if (outcome.clean) this.ledger.release(runId);
    return outcome;
  }

  private startCheck(now: number) {
    const expiresAt = now + machineAllowanceMs(CHECK_LAUNCHES);
    const check = this.ledger.takeCheck(expiresAt, now);
    if (!check) return;
    logWarnings(check.warnings);
    this.work(check.runId, check.slot, async () => {
      const outcome = await this.occupy(check.runId, () =>
        judgeSlot(this.env, check.slot).check(check.runId, expiresAt)
      );
      if (outcome.kind === 'stopped') return;
      const languages = outcome.kind === 'done' ? outcome.value : [];
      const out = this.ledger.checked(languages, Date.now());
      console.info(JSON.stringify({ event: 'judge.check', languages }));
      if (out) console.error(JSON.stringify({ event: 'judge.out_of_service' }));
    });
  }

  /**
   * Delivers the verdict, then the end of the run, only within the run's own
   * time. Without a report, or if Web refuses it, the run ends as failed.
   */
  private async settle(
    runId: string,
    expiresAt: number,
    report?: string,
    delivered = false
  ) {
    const api = this.connection();
    let judged = delivered;
    if (report !== undefined && !judged) {
      const answer = await this.deliver(expiresAt, () =>
        api.result(runId, report)
      );
      if (answer === 'gone' || answer === 'expired') {
        this.ledger.reported(runId);
        return;
      }
      judged = answer === 'accepted';
      if (judged) this.ledger.delivered(runId);
    }
    // "gone" after a lost reply means that the first delivery had arrived.
    const answer = await this.deliver(expiresAt, () =>
      api.complete(runId, judged)
    );
    if (answer !== 'accepted' && answer !== 'gone')
      console.warn('Judge run could not be ended');
    this.ledger.reported(runId);
  }

  private async deliver(
    expiresAt: number,
    send: () => Promise<Delivery>
  ): Promise<Delivery | 'expired'> {
    for (let attempt = 0; Date.now() < expiresAt; attempt += 1) {
      try {
        return await send();
      } catch {
        const wait =
          DELIVERY_WAITS_MS[Math.min(attempt, DELIVERY_WAITS_MS.length - 1)];
        await scheduler.wait(wait ?? 1000);
      }
    }
    return 'expired';
  }

  /**
   * A restart loses the jobs in memory. Their machines are ended and the runs
   * reported, never repeated.
   */
  private recover(rows: JudgeRow[], now: number) {
    for (const row of rows) {
      if (this.live.has(row.run_id)) continue;
      this.ledger.attempt(row.run_id);
      this.work(row.run_id, null, async () => {
        const { slot } = row;
        await Promise.all([
          slot === null
            ? undefined
            : judgeSlot(this.env, slot)
                .stop(row.run_id)
                .then((gone) => {
                  if (gone) this.ledger.release(row.run_id);
                })
                .catch(() => console.warn('Judge machine teardown failed')),
          row.reported
            ? undefined
            : this.settle(
                row.run_id,
                Math.max(row.expires_at, now),
                undefined,
                Boolean(row.delivered)
              ),
        ]);
      });
    }
  }
}
