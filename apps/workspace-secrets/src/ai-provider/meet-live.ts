import {
  AI_PROVIDER_ORIGINS,
  allowsWorkspaceAiProviderKeys,
  MEET_GEMINI_LIVE_MODEL,
  type MeetLiveKeyInput,
  type MeetLiveKeyMintResult,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import type { BrokerDeps } from './broker';
import {
  PlatformKeyChanged,
  resolvePlatform,
  withPlatformKey,
} from './platform';
import { sendUnderGrant } from './rollout-grant';
import {
  admitWorkspaceKeyUse,
  withWorkspaceKey,
  WorkspaceKeyChanged,
} from './workspace-keys';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export async function mintMeetLiveKeyToken(
  deps: BrokerDeps,
  input: MeetLiveKeyInput
): Promise<MeetLiveKeyMintResult> {
  if (
    typeof input?.wsId !== 'string' ||
    !UUID.test(input.wsId) ||
    typeof input.actorId !== 'string' ||
    !UUID.test(input.actorId) ||
    (input.source !== undefined &&
      input.source !== 'workspace' &&
      input.source !== 'platform') ||
    (input.source !== 'platform' &&
      !allowsWorkspaceAiProviderKeys(deps.env, input.wsId)) ||
    typeof input?.keyRef !== 'string' ||
    !input.keyRef.trim() ||
    input.keyRef.length > 60 ||
    (input.feature !== 'meet_room_voice' &&
      input.feature !== 'meet_live_private')
  )
    return { status: 'unavailable' };

  const key = { ...input, group: 'meet', provider: 'google' } as const;
  const upstream = deps.upstream ?? fetch;
  // A workspace token must not outlive the rollout grant (`notAfter`).
  const mint = async (
    apiKey: string,
    now: number,
    notAfter = Number.POSITIVE_INFINITY
  ): Promise<MeetLiveKeyMintResult> => {
    const within = (ms: number) =>
      new Date(Math.min(now + ms, notAfter)).toISOString();
    const response = await upstream(
      new Request(new URL('/v1alpha/auth_tokens', AI_PROVIDER_ORIGINS.google), {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(8_000),
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          uses: 1,
          expireTime: within(5 * 60_000),
          newSessionExpireTime: within(30_000),
          fieldMask: 'model,generationConfig.responseModalities',
          bidiGenerateContentSetup: {
            model: `models/${MEET_GEMINI_LIVE_MODEL}`,
            generationConfig: { responseModalities: ['AUDIO'] },
          },
        }),
      })
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { status: 'unavailable' };
    }
    const payload: unknown = await response.json();
    const token =
      payload && typeof payload === 'object' && 'name' in payload
        ? payload.name
        : undefined;
    return typeof token === 'string' &&
      /^auth_tokens\/[a-z0-9._~-]{1,256}$/iu.test(token)
      ? { status: 'ok', token }
      : { status: 'unavailable' };
  };
  try {
    const platform = await resolvePlatform(deps.env, key.provider);
    if (platform.state !== 'active') return { status: 'unavailable' };
    if (input.source === 'platform') {
      return await withPlatformKey(
        deps.env,
        key.provider,
        input.keyRef,
        (apiKey) => mint(apiKey, Date.now())
      );
    }
    return await withWorkspaceKey(deps, key, async (apiKey) => {
      const admitted = await admitWorkspaceKeyUse(deps.db, key);
      if (admitted === 'key_changed' || admitted === 'rate_limited')
        return { status: admitted };
      if (admitted !== 'admitted') return { status: 'unavailable' };
      return sendUnderGrant(deps.env, input.wsId, ({ expiresAt, now }) =>
        mint(apiKey, now, expiresAt)
      );
    });
  } catch (error) {
    return {
      status:
        error instanceof WorkspaceKeyChanged ||
        error instanceof PlatformKeyChanged
          ? 'key_changed'
          : 'unavailable',
    };
  }
}
