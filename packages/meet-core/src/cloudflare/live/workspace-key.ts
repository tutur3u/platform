import {
  type AiProviderBrokerPolicy,
  aiProviderBrokerPolicy,
  resolveAiCredential,
  resolveBrokerAiProvider,
} from '@tuturuuu/ai/routing/resolve';
import type {
  MeetAiProviderBrokerBinding,
  MeetLiveKeyInput,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { liveDatabase, type LiveEnvironment } from './storage';

export type MeetAiProviderEnv = {
  AI_BYOK_ENABLED?: string;
  AI_PROVIDER_BROKER?: unknown;
  GOOGLE_GENERATIVE_AI_API_KEY?: string;
};

export function meetAiBrokerPolicy(
  env: MeetAiProviderEnv
): AiProviderBrokerPolicy {
  return env.AI_PROVIDER_BROKER == null
    ? aiProviderBrokerPolicy(env.AI_BYOK_ENABLED)
    : 'required';
}

export function hasMeetAiProvider(env: MeetAiProviderEnv): boolean {
  return meetAiBrokerPolicy(env) === 'required'
    ? env.AI_PROVIDER_BROKER != null
    : Boolean(env.GOOGLE_GENERATIVE_AI_API_KEY);
}

export async function resolveLivePlatformKey(
  env: MeetAiProviderEnv,
  wsId: string,
  userId: string,
  feature: MeetLiveKeyInput['feature']
) {
  return resolveAiCredential(
    { feature, payerWsId: wsId, provider: 'google', userId },
    meetAiBrokerPolicy(env),
    {
      broker: env.AI_PROVIDER_BROKER ?? null,
      environmentKey: () => env.GOOGLE_GENERATIVE_AI_API_KEY,
    }
  );
}

export const WORKSPACE_KEY_LIVE_MAX_MS = 5 * 60_000;
export const WORKSPACE_KEY_STOP = 'workspace_key_unavailable';

export type LiveWorkspaceKey = {
  keyRef: string;
  expiresAt: number;
  started?: true;
};

export async function readLiveWorkspaceKeyRef(
  broker: MeetAiProviderBrokerBinding | undefined,
  wsId: string
) {
  if (!broker) return;
  try {
    const result = await resolveBrokerAiProvider(broker, {
      wsId,
      group: 'meet',
      provider: 'google',
      workspaceKeys: true,
    });
    if (result?.status !== 'ok') return;
    // The strict broker registry refuses every key, the workspace's
    // included, while the platform provider is unconfigured or unavailable.
    const platform = result.resolution.platform;
    if (
      platform?.state !== 'active' ||
      typeof platform.keyRef !== 'string' ||
      !platform.keyRef.trim()
    )
      return;
    const key = result.resolution.workspace;
    return key?.status === 'active' &&
      typeof key.keyRef === 'string' &&
      key.keyRef.trim()
      ? key.keyRef
      : undefined;
  } catch {
    return;
  }
}

export async function requireLiveWorkspaceKey(
  env: LiveEnvironment,
  meetingId: string,
  workspaceId: string,
  keyRef: string
) {
  const [current, selection] = await Promise.all([
    readLiveWorkspaceKeyRef(env.AI_PROVIDER_BROKER, workspaceId),
    liveDatabase<Array<{ credit_source: string }>>(
      env,
      `meet_ai_room_settings?meeting_id=eq.${encodeURIComponent(meetingId)}&payer_ws_id=eq.${encodeURIComponent(workspaceId)}&select=credit_source&limit=1`,
      { schema: 'private' }
    ),
  ]);
  if (current !== keyRef || selection[0]?.credit_source !== 'workspace_key')
    throw new Error(WORKSPACE_KEY_STOP);
}

export async function mintLiveWorkspaceToken(
  broker: MeetAiProviderBrokerBinding | undefined,
  input: MeetLiveKeyInput
) {
  const minted = await broker?.mintMeetLiveKeyToken(input);
  if (
    minted?.status !== 'ok' ||
    typeof minted.token !== 'string' ||
    !minted.token
  )
    throw new Error(WORKSPACE_KEY_STOP);
  return minted.token;
}

export async function resolveLivePlatformAuth(
  env: MeetAiProviderEnv & { AI_PROVIDER_BROKER?: MeetAiProviderBrokerBinding },
  wsId: string,
  actorId: string,
  feature: MeetLiveKeyInput['feature']
) {
  const credential = await resolveLivePlatformKey(env, wsId, actorId, feature);
  if (!credential.ok) throw new Error('Live provider unavailable');
  if (credential.source === 'environment') {
    return { apiKey: credential.providerOptions.apiKey, ephemeral: false };
  }
  const apiKey = await mintLiveWorkspaceToken(env.AI_PROVIDER_BROKER, {
    wsId,
    actorId,
    keyRef: credential.keyRef,
    source: 'platform',
    feature,
  });
  return { apiKey, ephemeral: true };
}
