export const SIMULATION_RUN_TIMEOUT_MS = 5 * 60_000;

type TerminalStatus = 'completed' | 'skipped' | 'failed' | 'stopped';
export type TickResult = {
  status: TerminalStatus;
  actions: number;
  reservedSpendUnits: number;
};
export type TickScope = { serverId: string; tickWindowId: string };
type ClaimScope = { serverId: string | null; tickWindowId: string };
type ActionScope = TickScope & { actionIndex: number };

export type SimulationStore = {
  /** Missing fences are closed. A server lookup must check its fence and the global fence. */
  isStopped(serverId: string | null): Promise<boolean>;
  listServers(limit: number): Promise<readonly string[]>;
  /** Atomically claim the scope once in durable storage. Stale claims remain consumed. */
  claim(scope: ClaimScope): Promise<string | null>;
  finish(claimId: string, result: TickResult): Promise<void>;
};

export type PlannedAction =
  | { kind: 'done' | 'retry' | 'skipped' }
  | { kind: 'local'; execute(): Promise<void> }
  | { kind: 'llm'; maxSpendUnits: number; execute(): Promise<void> };

export type SimulationLimits = {
  maxServersPerRun: number;
  maxActionsPerServer: number;
  /** Integer units of 0.0001 in the provider billing currency, across the whole cron window. */
  maxLlmSpendPerTick: number;
  /** Additional planning attempts per action. Dispatches are never retried. */
  maxRetries: number;
};

type SchedulerOptions = {
  store: SimulationStore;
  limits: SimulationLimits;
  /** Planning is read-only. LLM execute must make at most one request with a provider-side maximum cost at or below maxSpendUnits. */
  planAction(scope: ActionScope): Promise<PlannedAction>;
  clock?: () => number;
};

type RunResult = TickResult & {
  ticks: Array<TickResult & { serverId: string }>;
};

function result(
  status: TerminalStatus,
  actions = 0,
  reservedSpendUnits = 0
): TickResult {
  return { status, actions, reservedSpendUnits };
}

function boundedInt(value: number, minimum: number, maximum: number) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum)
    throw new RangeError('Invalid Labs simulation limit');
  return value;
}

export function createSimulationScheduler({
  store,
  limits,
  planAction,
  clock = Date.now,
}: SchedulerOptions) {
  const maxServers = boundedInt(limits.maxServersPerRun, 1, 16);
  const maxActions = boundedInt(limits.maxActionsPerServer, 1, 16);
  const maxSpend = boundedInt(limits.maxLlmSpendPerTick, 0, 1_000_000);
  const maxRetries = boundedInt(limits.maxRetries, 0, 3);

  async function runServer(
    scope: TickScope,
    budget: { remaining: number; actions: number },
    deadline: number
  ): Promise<TickResult> {
    const { serverId } = scope;
    const claimId = await store.claim(scope);
    if (!claimId) return result('skipped');
    let actions = 0;
    let reserved = 0;
    let status: TerminalStatus = 'skipped';
    try {
      actionLoop: for (
        let actionIndex = 0;
        actionIndex < maxActions;
        actionIndex++
      ) {
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          if (await store.isStopped(serverId)) {
            status = 'stopped';
            break actionLoop;
          }
          if (clock() >= deadline) {
            status = 'failed';
            break actionLoop;
          }

          const plan = await planAction({ ...scope, actionIndex });
          if (plan.kind === 'retry') {
            if (attempt < maxRetries) continue;
            status = 'failed';
            break actionLoop;
          }
          if (plan.kind === 'done' || plan.kind === 'skipped') break actionLoop;
          if (plan.kind !== 'local' && plan.kind !== 'llm')
            throw new Error('Invalid Labs action');

          const spend =
            plan.kind === 'llm'
              ? boundedInt(plan.maxSpendUnits, 1, 1_000_000)
              : 0;
          if (spend > budget.remaining) break actionLoop;
          if (await store.isStopped(serverId)) {
            status = 'stopped';
            break actionLoop;
          }
          if (clock() >= deadline) {
            status = 'failed';
            break actionLoop;
          }

          // Reserve the worst-case charge even when a provider response is lost.
          budget.remaining -= spend;
          reserved += spend;
          actions++;
          budget.actions++;
          await plan.execute();
          status = 'completed';
          break;
        }
      }
      if (await store.isStopped(serverId)) status = 'stopped';
    } catch {
      status = 'failed';
    }
    const tick = result(status, actions, reserved);
    await store.finish(claimId, tick);
    return tick;
  }

  return {
    /** The trusted Cron/Queue adapter derives this key from the original scheduled time on every delivery. */
    async run(tickWindowId: string): Promise<RunResult> {
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(tickWindowId))
        throw new RangeError('Invalid Labs cron window');
      const ticks: RunResult['ticks'] = [];
      const deadline = clock() + SIMULATION_RUN_TIMEOUT_MS;
      const claimId = await store.claim({ serverId: null, tickWindowId });
      if (!claimId) return { ...result('skipped'), ticks };
      const budget = { remaining: maxSpend, actions: 0 };
      let status: TerminalStatus = 'skipped';
      try {
        let stopped = await store.isStopped(null);
        if (!stopped) {
          const servers = await store.listServers(maxServers);
          for (const serverId of new Set(servers.slice(0, maxServers))) {
            stopped = await store.isStopped(null);
            if (stopped) break;
            if (clock() >= deadline)
              throw new Error('Labs run deadline reached');
            ticks.push({
              serverId,
              ...(await runServer(
                { serverId, tickWindowId },
                budget,
                deadline
              )),
            });
          }
        }
        if (stopped || (await store.isStopped(null))) status = 'stopped';
        else if (ticks.some((tick) => tick.status === 'failed'))
          status = 'failed';
        else if (ticks.some((tick) => tick.status === 'completed'))
          status = 'completed';
        else if (ticks.some((tick) => tick.status === 'stopped'))
          status = 'stopped';
      } catch {
        status = 'failed';
      }
      const summary = result(
        status,
        budget.actions,
        maxSpend - budget.remaining
      );
      await store.finish(claimId, summary);
      return { ...summary, ticks };
    },
  };
}
