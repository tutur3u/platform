import { createGoogleGenerativeAI } from '@ai-sdk/google';
import type { LanguageModel } from 'ai';
import { NextResponse } from 'next/server';
import {
  type AiProviderBrokerPolicy,
  resolveAiCredential,
  type ResolverDeps,
} from '../../routing/resolve';
import { getAiProviderBroker } from '../../routing/runtime';
import type { CreatePostOptions } from './create-post-options';

/** A ChatGPT subscription model, or the response that refuses the request. */
export async function resolveSubscriptionModel(
  subscription: NonNullable<CreatePostOptions['subscription']>,
  userId: string,
  model: string | undefined
): Promise<{ model: LanguageModel } | { response: NextResponse }> {
  try {
    return { model: await subscription.resolveModel(userId, model) };
  } catch (error) {
    const failure = subscription.errorResponse?.(error);
    return {
      response: NextResponse.json(
        {
          error: failure?.message ?? subscription.onError(),
          code: failure?.code ?? 'CHATGPT_CONNECTION_REQUIRED',
        },
        { status: failure?.status ?? 403 }
      ),
    };
  }
}

/**
 * The Gemini model for shared chat, through `@tuturuuu/ai/routing`:
 * platform managed keys through the secrets broker, or the environment key
 * while Google is unmanaged. Chat settles AI credits for every request, so
 * workspace keys are not used here until chat billing settles BYOK requests.
 * Resolved before the credit preflight, so a refusal never holds credits.
 */
export async function resolveChatGoogleModel(
  isMiraMode: boolean,
  payerWsId: string | null | undefined,
  modelId: string,
  brokerPolicy: AiProviderBrokerPolicy,
  deps?: ResolverDeps
): Promise<{ model: LanguageModel } | { response: NextResponse }> {
  const broker =
    deps?.broker === undefined ? getAiProviderBroker() : deps.broker;
  const credential = await resolveAiCredential(
    {
      feature: isMiraMode ? 'mira_chat' : 'chat',
      payerWsId: payerWsId ?? '',
      provider: 'google',
    },
    brokerPolicy,
    { ...deps, broker }
  );
  const bareModelId = modelId.split('/').slice(-1)[0]!;
  if (!credential.ok && broker === null && brokerPolicy === 'legacy-env') {
    // Without a broker this is the environment path of every deployment that
    // has not bound the secrets Worker: the SDK reads its key at call time.
    return { model: createGoogleGenerativeAI()(bareModelId) };
  }
  if (!credential.ok) {
    return {
      response: NextResponse.json(
        {
          code: credential.refusal.code,
          error: 'AI provider unavailable',
          fix: credential.refusal.fix,
        },
        { status: 503 }
      ),
    };
  }
  const provider = createGoogleGenerativeAI(credential.providerOptions);
  return { model: provider(bareModelId) };
}
