import { readWorldsConsolidationGate } from './consolidation-flag.ts';

export async function readWorkerConsolidationGate() {
  const { env } = await import('cloudflare:workers');
  return readWorldsConsolidationGate(env);
}
