import { MEET_GEMINI_LIVE_MODEL } from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COHORT_PEER,
  env,
  fakeDb,
  KEY,
  payloadRow,
  rolloutTestTime,
  SECRET,
  USER,
  WS,
} from './broker-test-fixtures';
import { mintMeetLiveKeyToken } from './meet-live';
import { resolvePlatform, withPlatformKey } from './platform';

vi.mock(
  '@tuturuuu/utils/workspace-secrets/ai-byok-approval',
  async (original) => ({
    ...(await original<
      typeof import('@tuturuuu/utils/workspace-secrets/ai-byok-approval')
    >()),
    AI_BYOK_APPROVAL: (await import('./broker-test-fixtures'))
      .byokApprovalFixture,
  })
);
vi.mock('./platform', async (original) => ({
  ...(await original<typeof import('./platform')>()),
  resolvePlatform: vi.fn(),
  withPlatformKey: vi.fn(),
}));

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(rolloutTestTime);
  vi.mocked(resolvePlatform).mockResolvedValue({
    state: 'active',
    keyRef: 'platform:1',
  });
});
afterEach(() => vi.restoreAllMocks());

describe('Meet Live workspace keys', () => {
  const input = {
    wsId: WS,
    actorId: USER,
    keyRef: `${SECRET}:2`,
    feature: 'meet_room_voice' as const,
  };

  it('mints a bounded token only after auditing the current Google key', async () => {
    const row = await payloadRow('active', ['meet'], 'AI_PROVIDER_KEY:google');
    const { calls, db } = fakeDb({
      get_workspace_ai_provider_key_payload: () => [row],
    });
    const upstream = vi.fn<typeof fetch>(async (input, init) => {
      const request = new Request(input, init);
      expect(calls.at(-1)).toMatchObject({
        name: 'admit_workspace_ai_provider_key_use',
        args: {
          p_actor_user_id: USER,
          p_feature: 'meet_room_voice',
          p_provider: 'google',
        },
      });
      expect(request.url).toBe(
        'https://generativelanguage.googleapis.com/v1alpha/auth_tokens'
      );
      expect(request.headers.get('x-goog-api-key')).toBe(KEY);
      expect(request.redirect).toBe('manual');
      expect(await request.json()).toMatchObject({
        uses: 1,
        fieldMask: 'model,generationConfig.responseModalities',
        bidiGenerateContentSetup: {
          model: `models/${MEET_GEMINI_LIVE_MODEL}`,
          generationConfig: { responseModalities: ['AUDIO'] },
        },
      });
      return Response.json({ name: 'auth_tokens/test-live' });
    });
    const result = await mintMeetLiveKeyToken({ db, env, upstream }, input);
    expect(result).toEqual({ status: 'ok', token: 'auth_tokens/test-live' });
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(upstream).toHaveBeenCalledOnce();
  });

  it.each([
    { AI_BYOK_WORKSPACE_ALLOWLIST: '' },
    { AI_BYOK_WORKSPACE_ALLOWLIST: USER },
    { AI_BYOK_WORKSPACE_ALLOWLIST: `${WS},invalid` },
    // The approved size with another member, then other sizes.
    { AI_BYOK_WORKSPACE_ALLOWLIST: `${WS},${USER}` },
    { AI_BYOK_WORKSPACE_ALLOWLIST: WS },
    { AI_BYOK_WORKSPACE_ALLOWLIST: `${WS},${COHORT_PEER},${USER}` },
    { AI_BYOK_ALLOWLIST_EXPIRES_AT: '2026-12-01T00:00:00Z' },
    { AI_BYOK_ALLOWLIST_EXPIRES_AT: '2026-12-12T11:00:01Z' },
  ])('refuses Live minting outside a valid rollout grant', async (override) => {
    const { calls, db } = fakeDb({});
    const upstream = vi.fn();
    await expect(
      mintMeetLiveKeyToken(
        { db, env: { ...env, ...override }, upstream },
        input
      )
    ).resolves.toEqual({ status: 'unavailable' });
    expect(calls).toEqual([]);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each(['unmanaged', 'unavailable'] as const)(
    'refuses the workspace key when the platform provider is %s',
    async (state) => {
      vi.mocked(resolvePlatform).mockResolvedValue({ state });
      const { calls, db } = fakeDb({});
      const upstream = vi.fn();
      await expect(
        mintMeetLiveKeyToken({ db, env, upstream }, input)
      ).resolves.toEqual({ status: 'unavailable' });
      expect(calls).toHaveLength(0);
      expect(upstream).not.toHaveBeenCalled();
    }
  );

  it('mints a managed platform token bound to the resolved revision', async () => {
    const { calls, db } = fakeDb({});
    vi.mocked(withPlatformKey).mockImplementation(async (_, __, ___, mint) =>
      mint('fixture-platform-key')
    );
    const upstream = vi.fn<typeof fetch>(async (request) => {
      expect(new Request(request).headers.get('x-goog-api-key')).toBe(
        'fixture-platform-key'
      );
      return Response.json({ name: 'auth_tokens/platform-live' });
    });
    await expect(
      mintMeetLiveKeyToken(
        { db, env, upstream },
        {
          ...input,
          keyRef: 'platform:1',
          source: 'platform',
        }
      )
    ).resolves.toEqual({ status: 'ok', token: 'auth_tokens/platform-live' });
    expect(withPlatformKey).toHaveBeenCalledWith(
      env,
      'google',
      'platform:1',
      expect.any(Function)
    );
    expect(calls).toHaveLength(0);
  });

  it('refuses to mint after the key revision changes', async () => {
    const row = await payloadRow('active', ['meet'], 'AI_PROVIDER_KEY:google');
    const { db } = fakeDb({
      get_workspace_ai_provider_key_payload: () => [row],
      admit_workspace_ai_provider_key_use: () => 'key_changed',
    });
    const upstream = vi.fn();
    await expect(
      mintMeetLiveKeyToken({ db, env, upstream }, input)
    ).resolves.toEqual({
      status: 'key_changed',
    });
    expect(upstream).not.toHaveBeenCalled();
  });
});
