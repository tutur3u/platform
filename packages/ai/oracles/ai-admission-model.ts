/**
 * Independent reference model for Wave 2: Tuturuuu AI credit allowance,
 * token/cost pricing, tier model routing, chat credit settlement, and
 * workspace/AI Studio API key validation.
 *
 * Zero runtime imports from `packages/ai` or `packages/auth` production code.
 */

export const MODEL_CREDIT_UNIT_USD = 0.0001;
export const MODEL_MAX_OUTPUT_TOKENS = 65_536;

export const MODEL_CREATOR_GRANT_PERMS = new Set([
  'manage_courses',
  'manage_subscription',
]);
export const MODEL_EXPLICIT_GRANT_PERMS = new Set([
  'manage_mastermind',
  'operate_mira_channels',
]);

// ---------------------------------------------------------------------------
// 1. Token usage normalization & legacy disjoint bucket conversion
// ---------------------------------------------------------------------------

function clampNonNegInt(v: number | undefined): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
  const t = Math.trunc(v);
  return t > 0 ? t : 0;
}

export function modelNormalizeTokenUsage(usage: {
  inputTokens?: number;
  outputTokens?: number;
  outputTokenDetails?: { reasoningTokens?: number };
  reasoningTokens?: number;
}): { inputTokens: number; outputTokens: number; reasoningTokens: number } {
  const inputTokens = clampNonNegInt(usage.inputTokens);
  const outputTokens = clampNonNegInt(usage.outputTokens);
  const rawReasoning =
    usage.outputTokenDetails?.reasoningTokens !== undefined
      ? usage.outputTokenDetails.reasoningTokens
      : usage.reasoningTokens;
  const reasoningTokens = Math.min(outputTokens, clampNonNegInt(rawReasoning));
  return { inputTokens, outputTokens, reasoningTokens };
}

export function modelToLegacyTokenPricing(usage: {
  inputTokens?: number;
  outputTokens?: number;
  outputTokenDetails?: { reasoningTokens?: number };
  reasoningTokens?: number;
}): { inputTokens: number; outputTokens: number; reasoningTokens: number } {
  const norm = modelNormalizeTokenUsage(usage);
  return {
    inputTokens: norm.inputTokens,
    outputTokens: norm.outputTokens - norm.reasoningTokens,
    reasoningTokens: norm.reasoningTokens,
  };
}

// ---------------------------------------------------------------------------
// 2. Output capping & token credit estimation
// ---------------------------------------------------------------------------

export function modelResolveHighestTierCost(
  tiers: unknown,
  fallbackPrice: number | null | undefined
): number | null {
  if (Array.isArray(tiers) && tiers.length > 0) {
    let maxCost = -1;
    for (const tier of tiers) {
      const raw = (tier as { cost?: unknown } | null)?.cost;
      const n =
        typeof raw === 'number'
          ? raw
          : typeof raw === 'string' && raw.trim().length > 0
            ? Number(raw)
            : Number.NaN;
      if (!Number.isFinite(n) || n <= 0) return null;
      if (n > maxCost) maxCost = n;
    }
    return maxCost;
  }
  return fallbackPrice ?? null;
}

export function modelEstimateTokenCredits(params: {
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  inputPricePerToken: number;
  outputPricePerToken: number;
  markupMultiplier?: number;
}): number {
  const input = Math.max(0, params.inputTokens ?? 0);
  const output =
    Math.max(0, params.outputTokens ?? 0) +
    Math.max(0, params.reasoningTokens ?? 0);
  const markup = params.markupMultiplier ?? 1.0;
  if (
    !Number.isFinite(params.inputPricePerToken) ||
    params.inputPricePerToken < 0 ||
    !Number.isFinite(params.outputPricePerToken) ||
    params.outputPricePerToken <= 0 ||
    !Number.isFinite(markup) ||
    markup < 1
  ) {
    return Number.POSITIVE_INFINITY;
  }
  const usd =
    input * params.inputPricePerToken + output * params.outputPricePerToken;
  return (usd / MODEL_CREDIT_UNIT_USD) * markup;
}

export function modelComputeAffordableTokens(
  remainingCredits: number,
  outputPricePerToken: number,
  markupMultiplier = 1.0
): number {
  if (
    !Number.isFinite(remainingCredits) ||
    !Number.isFinite(outputPricePerToken) ||
    !Number.isFinite(markupMultiplier) ||
    remainingCredits <= 0 ||
    outputPricePerToken <= 0 ||
    markupMultiplier < 1
  ) {
    return 0;
  }
  const tokens = Math.floor(
    (remainingCredits * MODEL_CREDIT_UNIT_USD) /
      markupMultiplier /
      outputPricePerToken
  );
  return Number.isFinite(tokens) ? tokens : 0;
}

export function modelCapOutputTokens(
  maxOutputTokens: number | null,
  remainingCredits: number,
  outputPricePerToken: number | null,
  markupMultiplier = 1.0
): number | null {
  if (
    !Number.isFinite(remainingCredits) ||
    remainingCredits <= 0 ||
    !Number.isFinite(markupMultiplier) ||
    markupMultiplier < 1
  ) {
    return null;
  }
  if (
    maxOutputTokens !== null &&
    (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens <= 0)
  ) {
    return null;
  }
  if (
    outputPricePerToken === null ||
    !Number.isFinite(outputPricePerToken) ||
    outputPricePerToken <= 0
  ) {
    return null;
  }
  const affordable = modelComputeAffordableTokens(
    remainingCredits,
    outputPricePerToken,
    markupMultiplier
  );
  if (affordable < 1) return null;
  return Math.min(
    maxOutputTokens ?? MODEL_MAX_OUTPUT_TOKENS,
    affordable,
    MODEL_MAX_OUTPUT_TOKENS
  );
}

// ---------------------------------------------------------------------------
// 3. Model mapping & tier plan model selection
// ---------------------------------------------------------------------------

export function modelNormalizeStableModelId(modelId: string): string {
  const slash = modelId.indexOf('/');
  const prefix = slash === -1 ? '' : modelId.slice(0, slash + 1);
  const bare = slash === -1 ? modelId : modelId.slice(slash + 1);
  if (bare === 'gemini-3.1-flash-lite-preview' || bare === 'gemini-3-flash') {
    return `${prefix}gemini-3.1-flash-lite`;
  }
  return modelId;
}

export function modelResolveGatewayModelId(
  modelName: string,
  provider?: string
): string {
  const stable = modelNormalizeStableModelId(modelName);
  if (stable.includes('/')) return stable;
  return `${provider || 'google'}/${stable}`;
}

export function modelToBareModelName(gatewayModelId: string): string {
  const slash = gatewayModelId.indexOf('/');
  return slash === -1 ? gatewayModelId : gatewayModelId.slice(slash + 1);
}

export function modelIsGoogleModelId(modelId: string): boolean {
  const slash = modelId.indexOf('/');
  return slash === -1 || modelId.slice(0, slash) === 'google';
}

export function modelMatchesAllowedModel(
  modelName: string,
  allowedModels: string[]
): boolean {
  if (allowedModels.length === 0) return true;
  const resolved = modelResolveGatewayModelId(modelName);
  const bare = modelToBareModelName(resolved);
  for (const entry of allowedModels) {
    const normEntry = modelResolveGatewayModelId(entry);
    if (normEntry === resolved || modelToBareModelName(normEntry) === bare) {
      return true;
    }
  }
  return false;
}

export function modelFallbackPlanModelId(
  tier: string,
  capability: 'image' | 'language'
): string {
  if (capability === 'language') return 'google/gemini-3.1-flash-lite';
  if (
    tier === 'PLUS' ||
    tier === 'PRO' ||
    tier === 'MAX' ||
    tier === 'ULTRA' ||
    tier === 'ENTERPRISE'
  ) {
    return 'google/imagen-4.0-generate-001';
  }
  return 'google/imagen-4.0-fast-generate-001';
}

export type ModelPlanModelResult =
  | {
      ok: true;
      allocationId: string;
      modelId: string;
      source: 'global_default' | 'plan_default' | 'requested';
      tier: string;
    }
  | {
      ok: false;
      code: 'DEFAULT_MODEL_DISABLED' | 'DEFAULT_MODEL_INVALID';
    };

export function modelSelectEffectivePlanModel(args: {
  allocation: {
    id: string;
    tier: string;
    allowed_models: string[];
    default_language_model?: string | null;
    default_image_model?: string | null;
  };
  capability: 'image' | 'language';
  modelsById: Map<
    string,
    { id: string; is_enabled: boolean; type: 'image' | 'language' }
  >;
  globalDefault?: string | null;
  requestedModel?: string | null;
}): ModelPlanModelResult {
  const { allocation, capability, modelsById } = args;
  const req = args.requestedModel?.trim()
    ? modelResolveGatewayModelId(args.requestedModel)
    : null;
  if (req) {
    const row = modelsById.get(req);
    if (
      row &&
      row.is_enabled &&
      row.type === capability &&
      modelMatchesAllowedModel(req, allocation.allowed_models)
    ) {
      return {
        ok: true,
        allocationId: allocation.id,
        modelId: req,
        source: 'requested',
        tier: allocation.tier,
      };
    }
  }

  if (
    capability === 'language' &&
    !allocation.default_language_model &&
    args.globalDefault
  ) {
    const row = modelsById.get(args.globalDefault);
    if (
      row &&
      row.is_enabled &&
      row.type === capability &&
      modelMatchesAllowedModel(args.globalDefault, allocation.allowed_models)
    ) {
      return {
        ok: true,
        allocationId: allocation.id,
        modelId: args.globalDefault,
        source: 'global_default',
        tier: allocation.tier,
      };
    }
  }

  const configuredDefault =
    capability === 'language'
      ? allocation.default_language_model
      : allocation.default_image_model;
  const defaultId = modelNormalizeStableModelId(
    configuredDefault ?? modelFallbackPlanModelId(allocation.tier, capability)
  );
  const defRow = modelsById.get(defaultId);
  if (!defRow) return { ok: false, code: 'DEFAULT_MODEL_INVALID' };
  if (!defRow.is_enabled) return { ok: false, code: 'DEFAULT_MODEL_DISABLED' };
  if (defRow.type !== capability) {
    return { ok: false, code: 'DEFAULT_MODEL_INVALID' };
  }
  if (!modelMatchesAllowedModel(defaultId, allocation.allowed_models)) {
    return { ok: false, code: 'DEFAULT_MODEL_INVALID' };
  }
  return {
    ok: true,
    allocationId: allocation.id,
    modelId: defaultId,
    source: 'plan_default',
    tier: allocation.tier,
  };
}

// ---------------------------------------------------------------------------
// 4. API key prefix & permission model
// ---------------------------------------------------------------------------

export function modelExtractAiApiKeyPrefix(key: string): string | null {
  if (!key.startsWith('ttr_ai_')) return null;
  const sep = key.indexOf('_', 7);
  if (sep === -1) return null;
  const prefix = key.slice(0, sep);
  return prefix.length === 23 ? prefix : null;
}

export function modelHasPermission(
  permissions: readonly string[],
  permission: string
): boolean {
  if (permissions.includes(permission)) return true;
  if (!permissions.includes('admin')) return false;
  if (permission === 'admin') return false;
  if (MODEL_CREATOR_GRANT_PERMS.has(permission)) return false;
  if (MODEL_EXPLICIT_GRANT_PERMS.has(permission)) return false;
  return true;
}

export function modelCheckAiCredits(input: {
  wsId?: string;
  rpcError?: boolean;
  row?: {
    allowed?: unknown;
    remaining_credits?: unknown;
    tier?: string | null;
    max_output_tokens?: number | null;
    error_code?: string | null;
    error_message?: string | null;
  } | null;
}) {
  if (!input.wsId) {
    return {
      allowed: false,
      remainingCredits: 0,
      tier: 'FREE',
      maxOutputTokens: null,
      errorCode: 'CREDIT_CHECK_FAILED',
      errorMessage: 'Workspace ID is missing.',
    };
  }
  if (input.rpcError) {
    return {
      allowed: false,
      remainingCredits: 0,
      tier: 'FREE',
      maxOutputTokens: null,
      errorCode: 'CREDIT_CHECK_FAILED',
      errorMessage: 'AI credit check failed. Please try again.',
    };
  }
  const row = input.row;
  const raw = row?.remaining_credits;
  const bal =
    typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '')
      ? Number(raw)
      : Number.NaN;
  if (
    !row ||
    typeof row.allowed !== 'boolean' ||
    !Number.isFinite(bal) ||
    bal < 0
  ) {
    return {
      allowed: false,
      remainingCredits: 0,
      tier: 'FREE',
      maxOutputTokens: null,
      errorCode: 'CREDIT_CHECK_FAILED',
      errorMessage: 'AI credit check returned no result. Please try again.',
    };
  }
  return {
    allowed: row.allowed === true && bal > 0,
    remainingCredits: bal,
    tier: row.tier ?? 'FREE',
    maxOutputTokens: row.max_output_tokens ?? null,
    errorCode: row.error_code ?? null,
    errorMessage: row.error_message ?? null,
  };
}
