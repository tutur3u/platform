import {
  isWorldsConsolidationEnabled,
  type WorldsSessionEnv,
} from '../session/session.ts';
import {
  createSimulationScheduler,
  type SimulationLimits,
  type SimulationStore,
} from './simulation-scheduler.ts';

export type LabsScheduleEnv = WorldsSessionEnv & {
  WORLDS_LABS_CRON_ENABLED?: string;
};

type SimulationActionExecutor = Pick<
  Parameters<typeof createSimulationScheduler>[0],
  'planAction'
>;

export type LabsSimulationDependencies = {
  store: SimulationStore;
  executor: SimulationActionExecutor;
  limits: SimulationLimits;
};

export async function handleLabsScheduledTick(
  controller: { scheduledTime: number },
  env: LabsScheduleEnv,
  deps?: LabsSimulationDependencies
) {
  if (
    !isWorldsConsolidationEnabled(env) ||
    env.WORLDS_LABS_CRON_ENABLED !== 'true' ||
    !deps?.store ||
    !deps.executor
  )
    return { status: 'disabled' } as const;

  const { scheduledTime } = controller;
  if (!Number.isSafeInteger(scheduledTime) || scheduledTime < 0)
    throw new RangeError('Invalid Labs scheduled time');

  const { store, executor, limits } = deps;
  return createSimulationScheduler({
    store,
    limits,
    planAction: (scope) => executor.planAction(scope),
  }).run(`cron-${scheduledTime}`);
}
