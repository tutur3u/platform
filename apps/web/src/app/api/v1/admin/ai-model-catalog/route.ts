import {
  callGatewayCatalogRpc,
  type GatewayCatalogSyncArgs,
} from '@tuturuuu/ai/credits/gateway-catalog-database';
import { gatewayCatalogModelId } from '@tuturuuu/ai/credits/gateway-catalog-source';
import { runGatewayCatalogSync } from '@tuturuuu/ai/credits/gateway-catalog-sync';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { readRequestContentBody } from '@tuturuuu/utils/request-content-body';
import { connection } from 'next/server';
import { z } from 'zod';
import { catalogResponse, withCatalogAdmin } from './access';

export const maxDuration = 35;

const listQuery = z.object({
  id: gatewayCatalogModelId.optional(),
  after: gatewayCatalogModelId.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  q: z.string().max(100).default(''),
});

const tier = z.enum(['FREE', 'PLUS', 'PRO', 'MAX', 'ULTRA', 'ENTERPRISE']);
const dryRun = z.boolean().default(false);
const mutation = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.enum(['enable', 'disable']),
    id: gatewayCatalogModelId,
    dryRun,
  }),
  z.strictObject({
    action: z.literal('set-default'),
    id: gatewayCatalogModelId,
    tier: tier.optional(),
    dryRun,
  }),
  z.strictObject({
    action: z.enum(['link-plan', 'unlink-plan']),
    id: gatewayCatalogModelId,
    tier,
    dryRun,
  }),
  z.strictObject({ action: z.enum(['sync', 'stop', 'resume']), dryRun }),
]);

export const GET = withCatalogAdmin(async (request) => {
  await connection();
  const query = listQuery.safeParse(
    Object.fromEntries(request.nextUrl.searchParams)
  );
  if (!query.success) return catalogResponse({ error: 'invalid_query' }, 400);
  const { id, after, limit, q } = query.data;
  const client = await createAdminClient({ noCookie: true });
  const result = await callGatewayCatalogRpc(client, 'ai_model_catalog_read', {
    p_id: id,
    p_after: after ?? '',
    p_limit: limit,
    p_query: q,
  });
  if (!result && id) return catalogResponse({ error: 'model_not_found' }, 404);
  return catalogResponse(result);
});

export const POST = withCatalogAdmin(async (request, actorId) => {
  if (
    request.headers.get('content-type')?.split(';')[0]?.trim() !==
    'application/json'
  )
    return catalogResponse({ error: 'invalid_content_type' }, 415);
  const body = await readRequestContentBody(request, 2048);
  if (body?.kind === 'oversize')
    return catalogResponse({ error: 'payload_too_large' }, 413);
  const parsed = mutation.safeParse(body?.value);
  if (!parsed.success)
    return catalogResponse({ error: 'invalid_payload' }, 400);
  const input = parsed.data;
  const client = await createAdminClient({ noCookie: true });
  if (!('id' in input)) {
    const call = (args: GatewayCatalogSyncArgs) =>
      callGatewayCatalogRpc(client, 'ai_model_catalog_sync', args);
    if (input.action !== 'sync') {
      return catalogResponse(
        await call({
          p_action: input.action,
          p_actor: actorId,
          p_dry_run: input.dryRun,
        })
      );
    }
    const result = await runGatewayCatalogSync({
      call,
      actorId,
      dryRun: input.dryRun,
      signal: request.signal,
      apiKey: process.env.AI_GATEWAY_API_KEY ?? process.env.VERCEL_OIDC_TOKEN,
    });
    return catalogResponse(
      result,
      result.status === 'succeeded'
        ? 200
        : result.status === 'failed' || result.status === 'unknown'
          ? 502
          : 409
    );
  }

  const result = await callGatewayCatalogRpc(
    client,
    'ai_model_catalog_mutate',
    {
      p_actor: actorId,
      p_action: input.action,
      p_id: input.id,
      p_tier: 'tier' in input ? input.tier : undefined,
      p_dry_run: input.dryRun,
    }
  );
  if (result && typeof result === 'object' && 'error' in result) {
    return catalogResponse(
      result,
      result.error === 'model_not_found' || result.error === 'plan_not_found'
        ? 404
        : 409
    );
  }
  return catalogResponse(result);
});
