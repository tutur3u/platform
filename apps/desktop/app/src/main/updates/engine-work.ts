import { stateOf } from '../dictation/values.ts';
import { send } from '../engine/calls.ts';
import type { Session } from '../engine/contract.ts';
import { jobs } from '../local-models/values.ts';

const LIMIT_MS = 2_000;
const LIMITS = { sends: 1_024, takes: 256 * 1_024 };

/** A model is loading or being downloaded. Without a clear no, it says yes. */
export async function hasEngineWork(
  engine: Pick<Session, 'origin' | 'secret'>
): Promise<boolean> {
  const signal = AbortSignal.timeout(LIMIT_MS);
  const get = (path: string) =>
    send(engine, { method: 'GET', path }, null, LIMITS, signal);
  try {
    const [models, speech] = await Promise.all([
      get('/api/local-ai/jobs'),
      get('/api/voice/local'),
    ]);
    return (
      Object.values(jobs(models)).some(({ state }) => state === 'working') ||
      stateOf(speech).download.state === 'working'
    );
  } catch {
    return true;
  }
}
