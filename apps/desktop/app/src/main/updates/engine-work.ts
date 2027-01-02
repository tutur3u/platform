import type { Session } from '../engine/contract.ts';
import { heldBy } from '../engine/held.ts';

const LIMIT_MS = 2_000;

/** A model is loading or being downloaded. Without a clear no, it says yes. */
export async function hasEngineWork(
  engine: Pick<Session, 'origin' | 'secret'>
): Promise<boolean> {
  try {
    return (await heldBy(engine, LIMIT_MS)).includes('download');
  } catch {
    return true;
  }
}
