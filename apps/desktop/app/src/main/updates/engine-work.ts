import type { Stay } from '../../shared/update-stays.ts';
import { knownIdle } from '../engine/answers.ts';
import type { Session } from '../engine/contract.ts';
import { heldBy } from '../engine/held.ts';

const LIMIT_MS = 2_000;

/** A model is loading or an answer is written. Without a clear no, it says yes. */
export async function hasEngineWork(
  engine: Pick<Session, 'origin' | 'secret'>
): Promise<boolean> {
  try {
    const held = await heldBy(engine, LIMIT_MS);
    return held.includes('download') || held.includes('answering');
  } catch {
    return true;
  }
}

/**
 * Why a press may not end the engine while no window is open to ask the person.
 * After a transfer that broke off, only the engine knows of the answer.
 */
export async function whyEngineStays(
  engine: Pick<Session, 'origin' | 'secret'>
): Promise<Stay | null> {
  if (knownIdle(engine)) return null;
  try {
    const held = await heldBy(engine, LIMIT_MS);
    return held.includes('answering') ? 'writing' : null;
  } catch {
    return 'silent';
  }
}
