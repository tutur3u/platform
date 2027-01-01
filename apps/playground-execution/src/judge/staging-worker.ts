import { z } from 'zod';
import { authenticated, readBoundedJson } from '../protocol';
import { JudgeCoordinator as Coordinator } from './coordinator';
import { type JudgeEnv, WEB_ORIGIN } from './environment';
import type { StartPeriod } from './ledger';
import { runnerApi } from './runner-api';
import { STAGING_TOKEN, type StagingQueue } from './staging-queue';

export { JudgeSlot } from './slot';
export { StagingQueue } from './staging-queue';

interface StagingEnv extends JudgeEnv {
  JUDGE_COORDINATOR: DurableObjectNamespace<JudgeCoordinator>;
  JUDGE_STAGING_QUEUE: DurableObjectNamespace<StagingQueue>;
  JUDGE_STAGING_SECRET?: string;
}

const queue = (env: StagingEnv) =>
  env.JUDGE_STAGING_QUEUE.getByName('staging-queue');

/**
 * The production coordinator, talking to the synthetic queue instead of Web,
 * with the switches an acceptance run needs.
 */
export class JudgeCoordinator extends Coordinator {
  protected override openWebApi() {
    // The queue is a binding: no request leaves the Worker.
    return runnerApi(WEB_ORIGIN, STAGING_TOKEN, (request) =>
      queue(this.env as StagingEnv).fetch(request)
    );
  }

  protected override switchedOn() {
    return this.ctx.storage.kv.get<boolean>('staging-enabled') === true;
  }

  async switchTo(enabled: boolean) {
    this.ctx.storage.kv.put('staging-enabled', enabled);
    return this.wake();
  }

  /** Leaves `left` starts in the budget of the current day or month. */
  setStartsLeft(left: number, period: StartPeriod) {
    const { startsPerDay, startsPerMonth } = this.ledger.status(Date.now());
    const [query, limit] =
      period === 'day'
        ? ['UPDATE judge_gate SET starts = ? WHERE singleton = 1', startsPerDay]
        : [
            'UPDATE judge_month SET starts = ? WHERE singleton = 1',
            startsPerMonth,
          ];
    this.ctx.storage.sql.exec(query, Math.max(0, limit - left));
    return this.status();
  }

  crash() {
    this.ctx.abort('staging restart');
  }
}

const Action = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('switch'), enabled: z.boolean() }),
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({
    action: z.literal('enqueue'),
    payloads: z.array(z.unknown()).min(1).max(10),
    loseReplies: z.number().int().min(0).max(5).optional(),
  }),
  z.strictObject({
    action: z.literal('read'),
    runIds: z.array(z.uuid()).min(1).max(10),
  }),
  z.strictObject({
    action: z.literal('starts-left'),
    left: z.number().int().min(0).max(1000),
    period: z.enum(['day', 'month']),
  }),
  z.strictObject({ action: z.literal('crash') }),
]);

const json = (body: object, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function act(env: StagingEnv, input: z.infer<typeof Action>) {
  const coordinator = env.JUDGE_COORDINATOR.getByName('judge-coordinator');
  switch (input.action) {
    case 'switch':
      return coordinator.switchTo(input.enabled);
    case 'status':
      return {
        ...(await coordinator.status()),
        runner: await queue(env).runner(),
      };
    case 'enqueue':
      return {
        runIds: await queue(env).enqueue(input.payloads, input.loseReplies),
      };
    case 'read':
      return { runs: await queue(env).read(input.runIds) };
    case 'starts-left':
      return coordinator.setStartsLeft(input.left, input.period);
    case 'crash':
      // The call itself fails because the object it runs in is gone.
      await Promise.resolve(coordinator.crash()).catch(() => {});
      return { crashed: true };
  }
}

export default {
  async fetch(request, env): Promise<Response> {
    if (
      request.method !== 'POST' ||
      new URL(request.url).pathname !== '/staging'
    )
      return json({ error: 'Not found' }, 404);
    if (!authenticated(request, env.JUDGE_STAGING_SECRET))
      return json({ error: 'Unauthorized' }, 401);
    try {
      const input = Action.safeParse(
        await readBoundedJson(request, 512 * 1024).catch(() => undefined)
      );
      if (!input.success) return json({ error: 'Invalid request' }, 400);
      return json(await act(env, input.data));
    } catch {
      console.warn('Judge staging request failed');
      return json({ code: 'staging_unavailable' }, 503);
    }
  },
  async scheduled(_event, env) {
    await env.JUDGE_COORDINATOR.getByName('judge-coordinator').wake();
  },
} satisfies ExportedHandler<StagingEnv>;
