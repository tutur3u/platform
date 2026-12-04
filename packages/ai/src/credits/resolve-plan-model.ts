import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { WorkspaceProductTier } from '@tuturuuu/types';
import { getWorkspaceTier } from '@tuturuuu/utils/workspace-helper';
import { databaseErrorCode } from '../request-error-metadata';
import {
  matchesAllowedModel,
  normalizeStableModelId,
  resolveGatewayModelId,
} from './model-mapping';

export type PlanModelCapability = 'image' | 'language';

type AllocationRow = {
  allowed_models: string[];
  default_image_model?: string | null;
  default_language_model?: string | null;
  id: string;
  tier: WorkspaceProductTier;
};

type GatewayModelRow = {
  id: string;
  is_enabled: boolean;
  type: PlanModelCapability;
};

export class PlanModelResolutionError extends Error {
  code:
    | 'DEFAULT_MODEL_DISABLED'
    | 'DEFAULT_MODEL_INVALID'
    | 'NO_ALLOCATION'
    | 'WORKSPACE_ID_REQUIRED';

  constructor(code: PlanModelResolutionError['code'], message: string) {
    super(message);
    this.name = 'PlanModelResolutionError';
    this.code = code;
  }
}

export interface EffectivePlanModel {
  allocationId: string;
  modelId: string;
  source: 'global_default' | 'plan_default' | 'requested';
  tier: AllocationRow['tier'];
}

function getDefaultModelField(capability: PlanModelCapability) {
  return capability === 'language'
    ? 'default_language_model'
    : 'default_image_model';
}

function getFallbackPlanModelId(
  tier: WorkspaceProductTier,
  capability: PlanModelCapability
): string {
  if (capability === 'language') {
    return 'google/gemini-3.1-flash-lite';
  }

  switch (tier) {
    case 'FREE':
      return 'google/imagen-4.0-fast-generate-001';
    case 'PLUS':
    case 'PRO':
    case 'MAX':
    case 'ULTRA':
    case 'ENTERPRISE':
      return 'google/imagen-4.0-generate-001';
    default:
      return 'google/imagen-4.0-fast-generate-001';
  }
}

export function selectEffectivePlanModel(args: {
  allocation: AllocationRow;
  capability: PlanModelCapability;
  modelsById: Map<string, GatewayModelRow>;
  globalDefault?: string | null;
  requestedModel?: string | null;
}): EffectivePlanModel {
  const { allocation, capability, modelsById } = args;
  const requestedModel = args.requestedModel?.trim()
    ? resolveGatewayModelId(args.requestedModel)
    : null;
  const defaultModelId = normalizeStableModelId(
    allocation[getDefaultModelField(capability)] ??
      getFallbackPlanModelId(allocation.tier, capability)
  );

  if (requestedModel) {
    const requestedRow = modelsById.get(requestedModel);
    if (
      requestedRow?.is_enabled &&
      requestedRow.type === capability &&
      matchesAllowedModel(requestedModel, allocation.allowed_models)
    ) {
      return {
        allocationId: allocation.id,
        modelId: requestedModel,
        source: 'requested',
        tier: allocation.tier,
      };
    }
  }

  const globalDefault = args.globalDefault;
  if (
    capability === 'language' &&
    !allocation.default_language_model &&
    globalDefault
  ) {
    const globalRow = modelsById.get(globalDefault);
    if (
      globalRow?.is_enabled &&
      globalRow.type === capability &&
      matchesAllowedModel(globalDefault, allocation.allowed_models)
    ) {
      return {
        allocationId: allocation.id,
        modelId: globalDefault,
        source: 'global_default',
        tier: allocation.tier,
      };
    }
  }

  const defaultRow = modelsById.get(defaultModelId);
  if (!defaultRow) {
    throw new PlanModelResolutionError(
      'DEFAULT_MODEL_INVALID',
      `Default ${capability} model "${defaultModelId}" is missing from ai_gateway_models.`
    );
  }

  if (!defaultRow.is_enabled) {
    throw new PlanModelResolutionError(
      'DEFAULT_MODEL_DISABLED',
      `Default ${capability} model "${defaultModelId}" is currently disabled.`
    );
  }

  if (defaultRow.type !== capability) {
    throw new PlanModelResolutionError(
      'DEFAULT_MODEL_INVALID',
      `Default ${capability} model "${defaultModelId}" has incompatible type "${defaultRow.type}".`
    );
  }

  if (!matchesAllowedModel(defaultModelId, allocation.allowed_models)) {
    throw new PlanModelResolutionError(
      'DEFAULT_MODEL_INVALID',
      `Default ${capability} model "${defaultModelId}" is not included in the allocation allowlist.`
    );
  }

  return {
    allocationId: allocation.id,
    modelId: defaultModelId,
    source: 'plan_default',
    tier: allocation.tier,
  };
}

export async function resolvePlanModel(args: {
  capability: PlanModelCapability;
  requestedModel?: string | null;
  wsId?: string | null;
  /** Admin client resolved at request start; the fallback reads no cookies. */
  sbAdmin?: TypedSupabaseClient;
}): Promise<EffectivePlanModel> {
  if (!args.wsId) {
    throw new PlanModelResolutionError(
      'WORKSPACE_ID_REQUIRED',
      'Workspace ID is required to resolve a plan model.'
    );
  }

  const sbAdmin = args.sbAdmin ?? (await createAdminClient({ noCookie: true }));
  const privateDb = sbAdmin.schema('private');
  const tier = await getWorkspaceTier(args.wsId, {
    useAdmin: true,
    adminClient: sbAdmin,
  });

  const { data: allocationData, error: allocationError } = await sbAdmin
    .from('ai_credit_plan_allocations')
    .select('*')
    .eq('tier', tier)
    .eq('is_active', true)
    .maybeSingle();

  if (allocationError) {
    console.error('Failed to load AI credit allocation:', {
      code: databaseErrorCode(allocationError.code),
    });
    throw new PlanModelResolutionError(
      'NO_ALLOCATION',
      'AI credits are not enabled for this workspace plan.'
    );
  }

  const allocation = allocationData as AllocationRow | null;

  if (!allocation) {
    throw new PlanModelResolutionError(
      'NO_ALLOCATION',
      `No AI credit allocation configured for the ${tier} plan.`
    );
  }

  let globalDefault: string | null = null;
  if (args.capability === 'language' && !allocation.default_language_model) {
    const { data, error } = await privateDb
      .from('ai_studio_global_settings')
      .select('preferred_model')
      .eq('singleton', true)
      .maybeSingle();
    // The schema and the consuming Worker can be rolled out independently.
    // Retain the built-in fallback if the preference is unavailable.
    if (error && error.code !== '42703') {
      console.error('Failed to load global AI model preference:', {
        code: databaseErrorCode(error.code),
      });
    }
    globalDefault = data?.preferred_model ?? null;
  }

  const candidateIds = new Set<string>([
    normalizeStableModelId(
      allocation.default_language_model ??
        getFallbackPlanModelId(allocation.tier, 'language')
    ),
    normalizeStableModelId(
      allocation.default_image_model ??
        getFallbackPlanModelId(allocation.tier, 'image')
    ),
  ]);

  if (globalDefault) candidateIds.add(globalDefault);

  if (args.requestedModel?.trim()) {
    candidateIds.add(resolveGatewayModelId(args.requestedModel));
  }

  const { data: models, error: modelsError } = await privateDb
    .from('ai_gateway_models')
    .select('id, type, is_enabled')
    .in('id', Array.from(candidateIds));

  if (modelsError) {
    console.error('Failed to load AI gateway model details:', {
      code: databaseErrorCode(modelsError.code),
    });
    throw new PlanModelResolutionError(
      'DEFAULT_MODEL_INVALID',
      'Failed to load AI gateway model details.'
    );
  }

  const modelsById = new Map(
    ((models ?? []) as GatewayModelRow[]).map(
      (model) => [model.id, model] as const
    )
  );

  return selectEffectivePlanModel({
    allocation,
    capability: args.capability,
    modelsById,
    globalDefault,
    requestedModel: args.requestedModel,
  });
}
