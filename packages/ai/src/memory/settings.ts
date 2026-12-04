import type { AiMemoryProduct, AiMemorySettings } from './types';

const DEFAULT_SETTINGS: AiMemorySettings = {
  enabled: true,
  productEnabled: true,
  products: {},
};

// Lookup failure is not evidence that the current actor/product consented.
// Successful missing rows retain the existing defaults above.
const UNAVAILABLE_SETTINGS: AiMemorySettings = {
  enabled: false,
  productEnabled: false,
  products: {},
};

type RpcSettingsRow = {
  enabled?: boolean | null;
  product_enabled?: boolean | null;
  products?: Record<string, boolean> | null;
};

type SupabaseRpcClient = {
  schema: (schema: string) => {
    rpc: (
      fn: string,
      args: Record<string, unknown>
    ) => Promise<{ data: unknown; error: { message?: string } | null }>;
  };
};

async function createDefaultRpcClient() {
  const { createAdminClient } = await import('@tuturuuu/supabase/next/server');
  // Memory lookups run from tool calls that can outlive the request scope.
  return (await createAdminClient({
    noCookie: true,
  })) as unknown as SupabaseRpcClient;
}

function normalizeSettings(
  row: RpcSettingsRow | null | undefined,
  product: AiMemoryProduct
): AiMemorySettings {
  const products = (row?.products ?? {}) as AiMemorySettings['products'];
  const enabled = row?.enabled ?? DEFAULT_SETTINGS.enabled;
  const productEnabled =
    row?.product_enabled ??
    products[product] ??
    DEFAULT_SETTINGS.productEnabled;

  return {
    enabled,
    productEnabled,
    products,
  };
}

export async function getAiMemorySettings({
  db,
  product,
  userId,
  wsId,
}: {
  db?: SupabaseRpcClient;
  product: AiMemoryProduct;
  userId: string;
  wsId: string;
}): Promise<AiMemorySettings> {
  try {
    const client = db ?? (await createDefaultRpcClient());
    const { data, error } = await client
      .schema('private')
      .rpc('get_ai_memory_settings', {
        p_product: product,
        p_user_id: userId,
        p_ws_id: wsId,
      });

    if (error) return UNAVAILABLE_SETTINGS;

    const row = Array.isArray(data) ? data[0] : data;
    return normalizeSettings(row as RpcSettingsRow | null, product);
  } catch {
    return UNAVAILABLE_SETTINGS;
  }
}

export async function isAiMemoryEnabledForScope(args: {
  db?: SupabaseRpcClient;
  product: AiMemoryProduct;
  userId: string;
  wsId: string;
}) {
  const settings = await getAiMemorySettings(args);
  return settings.enabled && settings.productEnabled;
}

export async function disableAiMemoryForMeteringFailure({
  db,
  reason,
  userId,
  wsId,
}: {
  db?: SupabaseRpcClient;
  reason: string;
  userId: string;
  wsId: string;
}) {
  try {
    const client = db ?? (await createDefaultRpcClient());
    await client.schema('private').rpc('upsert_ai_memory_settings', {
      p_actor_user_id: userId,
      p_enabled: false,
      p_product_settings: {},
      p_user_id: userId,
      p_ws_id: wsId,
    });
    await client.schema('private').rpc('record_ai_memory_audit', {
      p_action: 'settings_update',
      p_actor_user_id: userId,
      p_metadata: {
        disabledBy: 'metered_embedding',
        reason,
      },
      p_product: null,
      p_user_id: userId,
      p_ws_id: wsId,
    });
  } catch {
    // Persisting the disable flag is best effort; failed reads deny admission.
  }
}
