import { type EngineNow, send } from '../engine/calls.ts';

/** The engine's own switch for Offline mode, beside the one it is started with. */
const SWITCH = 'offline-switch';
const LIMIT_MS = 3_000;

/**
 * An engine with this switch begins closed: it reaches no other computer until
 * the app has said that it may. It runs only while Offline mode is off, so it
 * is told once, right after it was checked. An engine without the switch goes by
 * the answer it was started with.
 */
export async function openOffline(
  engine: EngineNow,
  { features }: Record<string, unknown>,
  offline: boolean,
  ended: AbortSignal
): Promise<void> {
  if (offline || !Array.isArray(features) || !features.includes(SWITCH)) return;
  const said = (await send(
    engine,
    {
      ...{ method: 'PUT', path: '/api/desktop/offline' },
      body: { offline: false, turn: 1 },
    },
    null,
    { sends: 1_024, takes: 1_024 },
    AbortSignal.any([ended, AbortSignal.timeout(LIMIT_MS)])
  )) as { offline?: unknown } | null;
  if (said?.offline !== false) throw new Error('The engine stayed offline');
}
