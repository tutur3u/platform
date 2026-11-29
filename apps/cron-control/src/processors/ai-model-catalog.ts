import { runGatewayCatalogSync } from '@tuturuuu/ai/credits/gateway-catalog-sync';
import { withinDeadline } from './deadline';
import { postPrivateRpc } from './maintenance-rpc';
import type { ProcessorContext, ProcessorResult } from './types';

export async function reconcileAiModelCatalog(
  context: ProcessorContext
): Promise<ProcessorResult> {
  try {
    const report = await runGatewayCatalogSync({
      fetch: context.fetch,
      apiKey: context.env.AI_GATEWAY_API_KEY,
      signal: context.signal,
      fence: () => withinDeadline(context, context.fence),
      call: async (body) => {
        const result = await postPrivateRpc(
          context,
          'ai_model_catalog_sync',
          body
        );
        if (result.kind !== 'ok')
          throw new Error('Catalog sync RPC unavailable');
        return result.value;
      },
    });
    if (report.status === 'succeeded') {
      return {
        outcome: 'ok',
        detail: {
          synced: report.synced ?? 0,
          inserted: report.new ?? 0,
          deprecated: report.deprecated ?? 0,
          restored: report.restored ?? 0,
        },
      };
    }
    if (report.status === 'busy') return { outcome: 'ok', detail: { busy: 1 } };
    if (report.status === 'stopped' || report.status === 'stale')
      return { outcome: 'stopped', detail: {} };
    return {
      outcome: report.status === 'unknown' ? 'unknown' : 'failed',
      detail: {},
    };
  } catch {
    // The lease expires without retry if the RPC outcome is unknown.
    return { outcome: 'unknown', detail: {} };
  }
}
