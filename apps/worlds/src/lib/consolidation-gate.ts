import { createServerFn } from '@tanstack/react-start';

export type WorldsConsolidationGate = { consolidationEnabled: boolean };

export const WORLDS_CONSOLIDATION_DISABLED: WorldsConsolidationGate =
  Object.freeze({ consolidationEnabled: false });

/**
 * Reads `WORLDS_CONSOLIDATION_ENABLED` from the Worker env. Any failure,
 * including an env that cannot be read, keeps the consolidated sections off.
 */
export const loadWorldsConsolidationGate = createServerFn({
  method: 'GET',
}).handler(async (): Promise<WorldsConsolidationGate> => {
  try {
    const { readWorkerConsolidationGate } =
      await import('./consolidation-gate.server.ts');
    return await readWorkerConsolidationGate();
  } catch {
    return WORLDS_CONSOLIDATION_DISABLED;
  }
});

type GateLoader = () => Promise<WorldsConsolidationGate>;

let browserGate: Promise<WorldsConsolidationGate> | undefined;

async function readGate(load: GateLoader) {
  const gate = await load();
  return { consolidationEnabled: gate?.consolidationEnabled === true };
}

/**
 * Resolves the gate once per browser page session and once per server
 * request, so client navigations do not repeat the server read. A failed read
 * answers disabled and is not remembered, so the next navigation retries.
 */
export function getWorldsConsolidationGate(
  load: GateLoader = loadWorldsConsolidationGate
): Promise<WorldsConsolidationGate> {
  if (typeof window === 'undefined')
    return readGate(load).catch(() => WORLDS_CONSOLIDATION_DISABLED);
  browserGate ??= readGate(load).catch(() => {
    browserGate = undefined;
    return WORLDS_CONSOLIDATION_DISABLED;
  });
  return browserGate;
}

export function resetWorldsConsolidationGateForTest() {
  browserGate = undefined;
}
