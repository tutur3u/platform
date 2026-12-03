import 'server-only';
import {
  matchesAllowedModel,
  normalizeStableModelId,
  toBareModelName,
} from '@tuturuuu/ai/credits/model-mapping';
import type { MeetChatModel } from '@tuturuuu/ai/meetings/chat-usage';
import type { MeetAiTaskClass } from '@tuturuuu/internal-api/meet-ai-settings';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { getWorkspaceTier } from '@tuturuuu/utils/workspace-helper';
import { MeetCallAccessError } from '../../call/lib/call-access';

type Model = MeetChatModel & {
  name: string;
  contextWindow: number | null;
  outputLimit: number | null;
};

const taskBudget: Record<MeetAiTaskClass, { input: number; output: number }> = {
  chat: { input: 38_000, output: 2_048 },
  summary: { input: 64_000, output: 4_096 },
  transcription_notes: { input: 128_000, output: 8_192 },
};

export function eligibleMeetAiModels(
  models: readonly Model[],
  task: MeetAiTaskClass,
  inputSize = 0
) {
  const budget = taskBudget[task];
  const context = Math.max(budget.input, inputSize);
  const cost = (model: Model) =>
    context * model.inputPricePerToken +
    budget.output * model.outputPricePerToken;
  return models
    .filter(
      (model) =>
        !model.tieredPricing &&
        model.contextWindow !== null &&
        model.contextWindow >= context + budget.output &&
        (model.outputLimit === null || model.outputLimit >= budget.output)
    )
    .sort((a, b) => cost(a) - cost(b) || a.id.localeCompare(b.id));
}

export function orderMeetAiCandidates(
  models: readonly Model[],
  task: MeetAiTaskClass,
  selected?: string | null,
  inputSize?: number
) {
  const eligible = eligibleMeetAiModels(models, task, inputSize);
  if (!selected) return eligible.slice(0, 2);
  const preferred = eligible.find((model) => model.id === selected);
  if (!preferred)
    throw new MeetCallAccessError(
      402,
      'The selected model is not available for the paying workspace plan',
      'model_not_on_plan'
    );
  return [preferred, ...eligible.filter((model) => model !== preferred)].slice(
    0,
    2
  );
}

const priced = (price: number | null): price is number =>
  price !== null && Number.isFinite(price) && price >= 0;

export async function readMeetAiPlanModels(
  workspaceId: string
): Promise<Model[]> {
  const db = await createAdminClient({ noCookie: true });
  const tier = await getWorkspaceTier(workspaceId, { useAdmin: true });
  const [allocation, catalog, workspaceGrants] = await Promise.all([
    db
      .from('ai_credit_plan_allocations')
      .select('allowed_models')
      .eq('tier', tier)
      .eq('is_active', true)
      .maybeSingle(),
    db
      .schema('private')
      .from('ai_gateway_models')
      .select(
        'id, name, context_window, max_tokens, input_price_per_token, output_price_per_token, cache_read_price_per_token, input_tiers, output_tiers'
      )
      .eq('is_enabled', true)
      .eq('type', 'language')
      .eq('provider', 'google')
      .like('id', 'google/gemini-%'),
    db
      .schema('private')
      .from('ai_studio_workspace_model_grants')
      .select('model_id, enabled')
      .eq('ws_id', workspaceId),
  ]);
  if (allocation.error || catalog.error || workspaceGrants.error)
    throw new MeetCallAccessError(
      503,
      'Meeting AI model availability could not be verified',
      'temporary_error_retry'
    );
  if (!allocation.data) return [];
  const { allowed_models: allowed } = allocation.data;
  const grants = new Map(
    workspaceGrants.data.map(({ model_id, enabled }) => [model_id, enabled])
  );
  const restricted = Array.from(grants.values()).includes(true);
  return catalog.data.flatMap((model) => {
    if (
      model.id !== normalizeStableModelId(model.id) ||
      /(?:live|image|audio|tts|robotics|computer-use)/i.test(model.id) ||
      !matchesAllowedModel(model.id, allowed) ||
      grants.get(model.id) === false ||
      (restricted && grants.get(model.id) !== true) ||
      !priced(model.input_price_per_token) ||
      !priced(model.output_price_per_token)
    )
      return [];
    return [
      {
        id: model.id,
        name: model.name,
        providerModelId: toBareModelName(model.id),
        inputPricePerToken: model.input_price_per_token,
        outputPricePerToken: model.output_price_per_token,
        cacheReadPricePerToken: priced(model.cache_read_price_per_token)
          ? model.cache_read_price_per_token
          : null,
        tieredPricing: [model.input_tiers, model.output_tiers].some(
          (tiers) =>
            tiers !== null && (!Array.isArray(tiers) || tiers.length > 0)
        ),
        contextWindow: model.context_window,
        outputLimit: model.max_tokens,
      },
    ];
  });
}

export async function meetAiModelCandidates(
  payer: {
    workspaceId: string;
    models: Partial<Record<MeetAiTaskClass, string | null>>;
  },
  task: MeetAiTaskClass,
  inputSize?: number,
  /** The payer's plan models, when the caller started loading them earlier. */
  planModels?: Promise<Model[]>
) {
  const candidates = orderMeetAiCandidates(
    await (planModels ?? readMeetAiPlanModels(payer.workspaceId)),
    task,
    payer.models[task],
    inputSize
  );
  if (!candidates.length)
    throw new MeetCallAccessError(
      503,
      'No eligible meeting AI model is available',
      'model_unavailable'
    );
  return candidates;
}
