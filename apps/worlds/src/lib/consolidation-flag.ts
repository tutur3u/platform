import {
  isWorldsConsolidationEnabled,
  type WorldsSessionEnv,
} from '../session/session.ts';
import type { WorldsConsolidationGate } from './consolidation-gate.ts';

/** Anything but the exact text binding `'true'` keeps the gate closed. */
export function readWorldsConsolidationGate(
  env: unknown
): WorldsConsolidationGate {
  if (typeof env !== 'object' || env === null)
    return { consolidationEnabled: false };
  return {
    consolidationEnabled: isWorldsConsolidationEnabled(env as WorldsSessionEnv),
  };
}
