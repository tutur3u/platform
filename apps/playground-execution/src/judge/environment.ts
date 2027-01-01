import type { JudgeCoordinator } from './coordinator';
import type { JudgeSlot } from './slot';

export interface JudgeEnv {
  JUDGE_COORDINATOR: DurableObjectNamespace<JudgeCoordinator>;
  JUDGE_SLOT: DurableObjectNamespace<JudgeSlot>;
  JUDGE_RUNNER_TOKEN?: string;
  /** Only the exact text "true" takes work. */
  JUDGE_ENABLED?: string;
  JUDGE_MAX_CONCURRENT?: string;
  JUDGE_MAX_STARTS_PER_UTC_DAY?: string;
  JUDGE_MAX_STARTS_PER_UTC_MONTH?: string;
  JUDGE_MONTH_STARTS_ON?: string;
}

/** The only address the runner token is ever sent to. */
export const WEB_ORIGIN = 'https://tuturuuu.com';

export function judgeCoordinator(env: JudgeEnv) {
  return env.JUDGE_COORDINATOR.getByName('judge-coordinator');
}

export function judgeSlot(env: JudgeEnv, slot: number) {
  return env.JUDGE_SLOT.getByName(`slot-${slot}`);
}
