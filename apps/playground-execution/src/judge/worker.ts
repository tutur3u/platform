import { type JudgeEnv, judgeCoordinator } from './environment';

export { JudgeCoordinator } from './coordinator';
export { JudgeSlot } from './slot';

/**
 * Learners' jobs are fetched from Web through the runner protocol, so nothing
 * needs to reach this Worker from outside.
 */
export default {
  async fetch() {
    return new Response(null, { status: 404 });
  },
  async scheduled(_event, env) {
    const status = await judgeCoordinator(env).wake();
    const { day, month } = status.warnings;
    const working = status.mode === 'ready' && !day && !month;
    if (status.stuck || (status.mode !== 'paused' && !working))
      console.warn(JSON.stringify({ event: 'judge.status', ...status }));
  },
} satisfies ExportedHandler<JudgeEnv>;
