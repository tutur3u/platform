import { z } from 'zod';
import type { GatewayCatalogSyncArgs } from './gateway-catalog-database';
import {
  canRetryGatewayCatalog,
  fetchGatewayCatalog,
} from './gateway-catalog-source';

const replySchema = z.looseObject({
  status: z.enum(['ready', 'stopped', 'busy', 'stale', 'failed', 'succeeded']),
  runId: z.uuid().optional(),
  synced: z.number().optional(),
  new: z.number().optional(),
  updated: z.number().optional(),
  deprecated: z.number().optional(),
  restored: z.number().optional(),
});

export async function runGatewayCatalogSync(options: {
  call: (body: GatewayCatalogSyncArgs) => Promise<unknown>;
  actorId?: string;
  dryRun?: boolean;
  apiKey?: string;
  fetch?: typeof fetch;
  fence?: () => Promise<boolean>;
  signal?: AbortSignal;
}) {
  const { call, dryRun = false, fence = async () => true } = options;
  const common = { p_actor: options.actorId, p_dry_run: dryRun };

  if (!(await fence())) return { status: 'stopped' } as const;
  const begin = replySchema.parse(await call({ ...common, p_action: 'begin' }));
  if (begin.status !== 'ready') return begin;
  if (!dryRun && !begin.runId) throw new Error('Catalog sync lease missing');
  const leased = { ...common, p_run: begin.runId };

  async function stillOpen() {
    if (!(await fence())) return false;
    const result = replySchema.parse(
      await call({ ...leased, p_action: 'check' })
    );
    return result.status === 'ready';
  }

  const fetchRows = () => fetchGatewayCatalog(options);
  let applySubmitted = false;
  try {
    let rows: Awaited<ReturnType<typeof fetchRows>>;
    try {
      rows = await fetchRows();
    } catch (error) {
      if (!canRetryGatewayCatalog(error)) throw error;
      if (!(await stillOpen())) return { status: 'stopped' } as const;
      rows = await fetchRows();
    }
    if (!(await fence())) return { status: 'stopped' } as const;
    // A stop or a replacement lease after the provider fetch is checked in
    // the same database transaction that applies the snapshot.
    applySubmitted = true;
    return replySchema.parse(
      await call({ ...leased, p_action: 'apply', p_rows: rows })
    );
  } catch (error) {
    let recordedFailure = false;
    if (!dryRun) {
      try {
        const receipt = replySchema.parse(
          await call({ ...leased, p_action: 'failed' })
        );
        recordedFailure = receipt.status === 'failed';
      } catch {
        // The lease expires even if the failure write is unavailable.
        console.error('Gateway catalog sync outcome unavailable');
      }
    }
    const status =
      applySubmitted && !dryRun && !recordedFailure ? 'unknown' : 'failed';
    console.error('Gateway catalog sync did not receive a successful outcome', {
      status,
      kind: error instanceof Error ? error.name : 'Unknown',
    });
    return { status } as const;
  }
}
