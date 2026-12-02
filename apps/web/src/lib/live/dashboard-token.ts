import { createHash } from 'node:crypto';
import { legacyGoogleApiKey } from '@tuturuuu/ai/routing/legacy-provider';
import {
  abortLiveBillingSession,
  beginLiveBillingSession,
  LiveBillingError,
} from './billing';
import { LIVE_MODELS, PREFERRED_FLASH_LIVE_MODEL } from './models';
import { createConstrainedLiveToken } from './token-builder';

const DENIAL_TTL_MS = 10 * 60_000;
const MAX_DENIALS = 1024;
const denials = new Map<string, { at: number; reason: string }>();

function modelRefusal(error: unknown) {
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
}: Omit<Parameters<typeof beginLiveBillingSession>[0], 'expiresAt'> & {
  tokenConfig: Omit<
    Parameters<typeof createConstrainedLiveToken>[0],
    'model'
  > & {
    expiresAt: string;
  };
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
      return { billing, model, token };
    } catch (error) {
      await abortLiveBillingSession({
        liveSessionId: billing.liveSessionId,
        userId,
      }).catch(() => {
        throw new Error('Failed to release Live billing reservation');
      });
      throw error;
    }
  }

  if (
    previousModel !== LIVE_MODELS.flash ||
    process.env.NODE_ENV === 'production' ||
    process.env.GOOGLE_LIVE_MODEL !== PREFERRED_FLASH_LIVE_MODEL
  )
    return mint(previousModel);
  const preferredModel = PREFERRED_FLASH_LIVE_MODEL;

  const cacheKey = createHash('sha256')
    .update(
      JSON.stringify([
        legacyGoogleApiKey()?.trim(),
        accessWsId,
        billingWsId,
        preferredModel,
      ])
    )
    .digest('hex');
  const cachedDenial = denials.get(cacheKey);
  const recentlyDenied =
    cachedDenial != null && Date.now() - cachedDenial.at < DENIAL_TTL_MS;
  let reason: string;
  if (recentlyDenied) {
    reason = cachedDenial.reason;
  } else {
    try {
      return await mint(preferredModel);
    } catch (error) {
      const refusal = modelRefusal(error);
      if (!refusal) throw error;
      reason = refusal;
    }
    denials.delete(cacheKey);
    if (denials.size >= MAX_DENIALS) {
      const oldest = denials.keys().next();
      if (!oldest.done) denials.delete(oldest.value);
    }
    denials.set(cacheKey, { at: Date.now(), reason });
  }
  console.warn('live_model_fallback', {
    model: preferredModel,
    fallbackModel: previousModel,
    reason,
    cached: recentlyDenied,
    count: 1,
  });
  return mint(previousModel);
}
