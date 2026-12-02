import { webLegacyAiProviderRefusal } from '@/lib/web-identity-abuse-guard';
import { enforceAiDataConsent } from '@tuturuuu/ai/chat/ai-data-consent';
import { Behavior, Modality } from '@google/genai';
import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import { createClient } from '@tuturuuu/supabase/next/server';
import {
  normalizeWorkspaceId,
  verifyWorkspaceMembershipType,
} from '@tuturuuu/utils/workspace-helper';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import {
  ASSISTANT_LIVE_TOOL_CONFIG,
  DASHBOARD_LIVE_TOOL_DECLARATIONS,
} from '@/lib/live/assistant-tools';
import { LiveBillingError } from '@/lib/live/billing';
import { createDashboardLiveRelay } from '@/lib/live/dashboard-relay';
import {
  DashboardLiveStartUnreconciled,
  mintDashboardLiveToken,
} from '@/lib/live/dashboard-token';
import { buildLiveMiraPrompt } from '@/lib/live/mira-prompt';
import { getLiveModeScope, LIVE_MODELS } from '@/lib/live/models';
import {
  LiveMintCapError,
  readLiveMintConfig,
  reserveLiveMint,
} from '@/lib/live/mint-cap';
import {
  resolveBillingWorkspace,
  selectWebLiveAccessWorkspace,
} from '@/lib/live/web-billing';
import {
  type LiveEligibility,
  liveBlockedResponse,
  liveLimitResponse,
  resolveLiveEligibility,
} from '@/lib/live/eligibility';
import { LIVE_LIMIT_CODES } from '@/lib/live/eligibility-codes';

const RequestSchema = z.object({
  timezone: z.string().trim().min(1).max(100).optional(),
  mode: z.enum(['flash', 'pro']).default('flash'),
  transport: z.literal('qa-relay-v1').optional(),
  creditSource: z.enum(['personal', 'workspace']),
  creditWsId: z.string().trim().min(1).max(128).optional(),
  wsId: z.string().trim().min(1).max(128),
});

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  const parsed = RequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: 'Invalid request body' }, { status: 400 });
  }

  let releaseUnusedMint: (() => Promise<void>) | undefined;
  let eligibility: LiveEligibility | null = null;
  try {
    const supabase = await createClient(request);
    const { user } = await resolveAuthenticatedSessionUser(supabase);
    if (!user) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }
    // Native clients stream audio and video to Gemini: consent first.
    const consentRefusal = await enforceAiDataConsent(request, user.id);
    if (consentRefusal) return consentRefusal;

    const providerRefusal = webLegacyAiProviderRefusal();
    if (providerRefusal) return providerRefusal;
    const accessWsId = await normalizeWorkspaceId(
      selectWebLiveAccessWorkspace(parsed.data),
      supabase,
      request
    );
    const membership = await verifyWorkspaceMembershipType({
      supabase,
      userId: user.id,
      wsId: accessWsId,
    });
    if (membership.error === 'membership_lookup_failed') {
      return Response.json(
        { error: 'Failed to verify workspace access' },
        { status: 500 }
      );
    }
    if (!membership.ok) {
      return Response.json(
        {
          code: 'LIVE_BLOCKED',
          eligible: false,
          reason: 'role_not_allowed',
          error: 'You are not a member of this workspace',
        },
        { status: 403 }
      );
    }

    const normalizedCreditWsId = parsed.data.creditWsId
      ? await normalizeWorkspaceId(parsed.data.creditWsId, supabase, request)
      : undefined;
    const billingWsId = await resolveBillingWorkspace({
      accessWsId,
      creditSource: parsed.data.creditSource,
      creditWsId: normalizedCreditWsId,
      userId: user.id,
    });
    eligibility = await resolveLiveEligibility({
      userId: user.id,
      billingWsId,
    });
    if (!eligibility.eligible) return liveBlockedResponse(eligibility);
    const isFree = eligibility.isFree;
    const previousModel = LIVE_MODELS[parsed.data.mode];
    if (isFree && parsed.data.mode !== 'flash') {
      return Response.json(
        {
          code: 'LIVE_MODEL_NOT_ALLOWED',
          error: 'Live model is unavailable for this plan.',
        },
        { status: 403 }
      );
    }
    const config = readLiveMintConfig();
    const mint = await reserveLiveMint({ actorId: user.id, isFree, config });
    releaseUnusedMint = mint.release;
    const systemInstruction = await buildLiveMiraPrompt({
      supabase,
      user,
      wsId: accessWsId,
      timezone: parsed.data.timezone,
    });
    const expiresAt = mint.expiresAt;
    const relay =
      parsed.data.transport === 'qa-relay-v1' && parsed.data.mode === 'flash'
        ? createDashboardLiveRelay({
            actorId: user.id,
            browserOrigin: new URL(request.url).origin,
            mintId: mint.mintId,
            expiresAt,
          })
        : undefined;
    const { billing, model, token } = await mintDashboardLiveToken({
      accessWsId,
      billingWsId,
      model: previousModel,
      userId: user.id,
      prepareRelay: relay?.prepare,
      tokenConfig: {
        expiresAt,
        allowResumption: !isFree && !relay,
        responseModalities: [Modality.AUDIO],
        systemInstruction,
        toolConfig: ASSISTANT_LIVE_TOOL_CONFIG,
        tools: [
          {
            functionDeclarations: DASHBOARD_LIVE_TOOL_DECLARATIONS.map(
              (tool) => ({ ...tool, behavior: Behavior.NON_BLOCKING })
            ),
          },
          { googleSearch: {} },
        ],
      },
    });

    const response = Response.json(
      {
        expiresAt,
        liveSessionId: billing.liveSessionId,
        model,
        reservedCredits: billing.reservedCredits,
        ...(relay ? { relayBaseUrl: relay.baseUrl } : {}),
        scopeKey: getLiveModeScope(parsed.data.mode, model),
        token,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
    releaseUnusedMint = undefined;
    return response;
  } catch (error) {
    if (error instanceof DashboardLiveStartUnreconciled) {
      // The original admission expires through the store. Startup evidence
      // did not establish that it is safe to release that actor's lease.
      releaseUnusedMint = undefined;
    }
    if (
      error instanceof LiveMintCapError &&
      eligibility &&
      LIVE_LIMIT_CODES.has(error.code)
    ) {
      return liveLimitResponse({
        billing: eligibility.billing,
        code: error.code,
        retryAfterSeconds: error.retryAfter,
        tier: eligibility.tier,
      });
    }
    if (error instanceof LiveMintCapError) {
      return Response.json(
        {
          code: error.code,
          error:
            error.code === 'FREE_LIVE_DAILY_BUDGET_EXHAUSTED'
              ? 'Free Live voice has reached its daily budget. Please try again after the daily reset.'
              : 'Live token admission is unavailable.',
        },
        {
          status: error.status,
          headers: { 'Retry-After': String(error.retryAfter) },
        }
      );
    }
    if (error instanceof LiveBillingError) {
      return Response.json(
        { code: error.code, error: error.message },
        { status: error.status }
      );
    }
    console.error('Error generating ephemeral Live token');
    const notConfigured =
      error instanceof Error &&
      error.message.includes('GOOGLE_GENERATIVE_AI_API_KEY');
    return Response.json(
      {
        code: notConfigured ? 'LIVE_NOT_CONFIGURED' : 'LIVE_TOKEN_FAILED',
        error: notConfigured
          ? 'Live mode is not configured.'
          : 'Failed to generate token',
      },
      { status: 500 }
    );
  } finally {
    await releaseUnusedMint?.();
  }
}
