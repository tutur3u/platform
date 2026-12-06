import { createHmac } from 'node:crypto';
import { legacyGoogleApiKey } from '@tuturuuu/ai/routing/legacy-provider';
import {
  abortLiveBillingSession,
  beginLiveBillingSession,
  LiveBillingError,
  markLiveTokenIssued,
} from './billing';
import { LIVE_MODELS, PREFERRED_FLASH_LIVE_MODEL } from './models';
import { createConstrainedLiveToken } from './token-builder';

const DENIAL_TTL_MS = 10 * 60_000;
const MAX_DENIALS = 1024;
const denials = new Map<string, { at: number; reason: string }>();
const denialCacheKey = crypto.getRandomValues(new Uint8Array(32));

export function dashboardProviderDenialKey(
  credential: string | undefined,
  model: string
) {
  return createHmac('sha256', denialCacheKey)
    .update(JSON.stringify([credential, model]))
    .digest('hex');
}

export type PrepareDashboardLiveRelay = (input: {
  model: string;
  token: string;
}) => Promise<
  | { status: 'ready'; token: string }
  | { status: 'model_denied' }
  | { status: 'empty_failure' }
  | { status: 'failed' }
>;

class DashboardSetupModelDenied extends Error {}

export class DashboardLiveStartUnreconciled extends Error {
  constructor() {
    super('Unable to reconcile Live setup');
  }
}

function cacheDenial(key: string, reason: string) {
  denials.delete(key);
  if (denials.size >= MAX_DENIALS) {
    const oldest = denials.keys().next();
    if (!oldest.done) denials.delete(oldest.value);
  }
  denials.set(key, { at: Date.now(), reason });
}

function recentDenial(key: string) {
  const denial = denials.get(key);
  if (denial && Date.now() - denial.at < DENIAL_TTL_MS) return denial.reason;
  denials.delete(key);
}

function modelRefusal(error: unknown) {
  if (error instanceof DashboardSetupModelDenied) return 'provider_setup';
  if (error instanceof LiveBillingError) {
    if (
      error.code === 'MODEL_NOT_ALLOWED' ||
      error.code === 'PRICING_UNAVAILABLE'
    ) {
      return error.code;
    }
    return;
  }
  if (
    !(error instanceof Error) ||
    !('status' in error) ||
    typeof error.status !== 'number'
  )
    return;

  const { status } = error;
  if (status === 404 || status === 429) return `provider_${status}`;
  if (status !== 400 && status !== 403) return;

  // Token mint also returns 403 for invalid keys and caller policy.
  const message = error.message.slice(0, 4096);
  if (
    /\b(?:models\/gemini-|model\b|BidiGenerateContent)/i.test(message) &&
    /\b(?:not (?:allowed|supported|available|found|enabled)|unsupported|requires|tier|quota|PERMISSION_DENIED|FAILED_PRECONDITION|RESOURCE_EXHAUSTED)\b/i.test(
      message
    )
  )
    return `provider_${status}`;
}

export async function mintDashboardLiveToken({
  accessWsId,
  billingWsId,
  userId,
  model: previousModel,
  tokenConfig,
  prepareRelay,
}: Omit<Parameters<typeof beginLiveBillingSession>[0], 'expiresAt'> & {
  tokenConfig: Omit<
    Parameters<typeof createConstrainedLiveToken>[0],
    'model'
  > & {
    expiresAt: string;
  };
  prepareRelay?: PrepareDashboardLiveRelay;
}) {
  async function mint(model: string) {
    const billing = await beginLiveBillingSession({
      accessWsId,
      billingWsId,
      userId,
      model,
      expiresAt: tokenConfig.expiresAt,
    });
    try {
      const token = await createConstrainedLiveToken({ ...tokenConfig, model });
      const recordIssued = () =>
        markLiveTokenIssued({ liveSessionId: billing.liveSessionId, userId });
      if (!prepareRelay) {
        await recordIssued();
        return { billing, model, token };
      }
      const prepared = await prepareRelay({ model, token }).catch(() => ({
        status: 'failed' as const,
      }));
      if (prepared.status === 'model_denied')
        throw new DashboardSetupModelDenied();
      if (prepared.status === 'failed')
        throw new DashboardLiveStartUnreconciled();
      if (prepared.status === 'empty_failure')
        throw new Error('Live provider setup failed');
      await recordIssued();
      return { billing, model, token: prepared.token };
    } catch (error) {
      if (error instanceof DashboardLiveStartUnreconciled) throw error;
      const cancellation = await abortLiveBillingSession({
        liveSessionId: billing.liveSessionId,
        userId,
      }).catch(() => null);
      if (!cancellation?.closed) {
        if (prepareRelay) throw new DashboardLiveStartUnreconciled();
        throw new Error('Failed to release Live billing reservation');
      }
      throw error;
    }
  }

  if (
    !prepareRelay ||
    previousModel !== LIVE_MODELS.flash ||
    process.env.NODE_ENV === 'production' ||
    process.env.GOOGLE_LIVE_MODEL !== PREFERRED_FLASH_LIVE_MODEL
  )
    return mint(previousModel);
  const preferredModel = PREFERRED_FLASH_LIVE_MODEL;

  const providerKey = dashboardProviderDenialKey(
    legacyGoogleApiKey()?.trim(),
    preferredModel
  );
  const billingKey = JSON.stringify([accessWsId, billingWsId, preferredModel]);
  const cachedReason = recentDenial(providerKey) ?? recentDenial(billingKey);
  let reason: string;
  if (cachedReason) {
    reason = cachedReason;
  } else {
    try {
      return await mint(preferredModel);
    } catch (error) {
      const refusal = modelRefusal(error);
      if (!refusal) throw error;
      reason = refusal;
      cacheDenial(
        error instanceof LiveBillingError ? billingKey : providerKey,
        reason
      );
    }
  }
  console.warn('live_model_fallback', {
    model: preferredModel,
    fallbackModel: previousModel,
    reason,
    cached: Boolean(cachedReason),
    count: 1,
  });
  return mint(previousModel);
}
