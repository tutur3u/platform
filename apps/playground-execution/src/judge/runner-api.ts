import { z } from 'zod';
import { readBoundedJson } from '../protocol';
import type { JudgeLanguage } from './job';

const MAX_POLL_BYTES = 256 * 1024;
const TIMEOUT_MS = 20_000;

const PolledJob = z.object({
  runId: z.uuid(),
  command: z.array(z.string()).max(8).catch([]),
  timeoutSeconds: z.number().int().min(1).max(86_400).catch(1500),
});
export type PolledJob = z.infer<typeof PolledJob>;
const Poll = z.object({ jobs: z.array(PolledJob).max(1) });

export interface Readiness {
  ready: boolean;
  languages: JudgeLanguage[];
  reason: string | null;
}

/** `gone`: the run is finished or not ours. `refused`: retrying cannot help. */
export type Delivery = 'accepted' | 'gone' | 'refused';

export interface RunnerApi {
  heartbeat(readiness: Readiness): Promise<void>;
  poll(): Promise<PolledJob | undefined>;
  result(runId: string, report: string): Promise<Delivery>;
  complete(runId: string, succeeded: boolean): Promise<Delivery>;
}

/** The credential was not accepted, so asking again soon is pointless. */
export class RunnerRejected extends Error {}

export function runnerApi(
  origin: string,
  token: string | undefined,
  send: (request: Request) => Promise<Response> = (request) => fetch(request)
): RunnerApi {
  const base = new URL(origin);
  if (base.protocol !== 'https:' || base.origin !== origin)
    throw new Error('Invalid judge runner origin');

  async function call(path: string, body?: object): Promise<Response> {
    if (!token) throw new RunnerRejected('Judge runner token missing');
    const response = await send(
      new Request(new URL(`/api/v1/devboxes/agents/${path}`, base), {
        method: body ? 'POST' : 'GET',
        headers: {
          'X-Devbox-Runner-Token': token,
          'User-Agent': 'tuturuuu-learn-judge',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        // The token goes to this origin only, never along a redirect.
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    );
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel();
      throw new RunnerRejected('Judge runner token not accepted');
    }
    return response;
  }

  async function deliver(body: object): Promise<Delivery> {
    const { status, body: content } = await call('events', body);
    await content?.cancel();
    if (status === 200) return 'accepted';
    if (status === 404) return 'gone';
    if (status === 400 || status === 413 || status === 422) return 'refused';
    throw new Error('Judge delivery was not accepted');
  }

  return {
    async heartbeat(judge) {
      const response = await call('heartbeat', {
        capabilities: {
          cli: { name: 'tuturuuu-learn-judge', version: '1' },
          executionMode: 'judge-only',
          judge,
          reportedAt: new Date().toISOString(),
        },
      });
      await response.body?.cancel();
      if (response.status !== 200)
        throw new Error('Judge heartbeat was not accepted');
    },
    async poll() {
      const response = await call('poll');
      if (response.status !== 200) {
        await response.body?.cancel();
        throw new Error('Judge poll was not accepted');
      }
      return Poll.parse(await readBoundedJson(response, MAX_POLL_BYTES))
        .jobs[0];
    },
    result: (runId, message) =>
      deliver({ runId, events: [{ eventType: 'judge_result', message }] }),
    complete: (runId, succeeded) =>
      deliver({
        runId,
        completion: succeeded
          ? { exitCode: 0, status: 'succeeded' }
          : { exitCode: 1, status: 'failed' },
      }),
  };
}
