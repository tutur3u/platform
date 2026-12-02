import { expect, it, vi } from 'vitest';
import {
  readLiveWorkspaceKeyRef,
  resolveLivePlatformAuth,
} from './workspace-key';

const broker = (resolution: unknown) =>
  ({
    resolveAiProvider: vi.fn(async () => ({ status: 'ok', resolution })),
  }) as unknown as Parameters<typeof readLiveWorkspaceKeyRef>[0];
const workspace = { status: 'active', keyRef: 'ws-key' };

it('returns an active workspace key only while the platform registry admits it', async () => {
  await expect(
    readLiveWorkspaceKeyRef(
      broker({ platform: { state: 'active', keyRef: 'p' }, workspace }),
      'ws'
    )
  ).resolves.toBe('ws-key');
  for (const platform of [
    { state: 'unavailable' },
    { state: 'unmanaged' },
    { state: 'active', keyRef: 42 },
    undefined,
  ])
    expect(
      await readLiveWorkspaceKeyRef(broker({ platform, workspace }), 'ws')
    ).toBeUndefined();
});

it('returns nothing for an inactive key, a refusal or a broker failure', async () => {
  expect(
    await readLiveWorkspaceKeyRef(
      broker({
        platform: { state: 'active', keyRef: 'p' },
        workspace: { status: 'invalid' },
      }),
      'ws'
    )
  ).toBeUndefined();
  expect(
    await readLiveWorkspaceKeyRef(
      {
        resolveAiProvider: vi.fn(async () => {
          throw new Error('down');
        }),
      } as unknown as Parameters<typeof readLiveWorkspaceKeyRef>[0],
      'ws'
    )
  ).toBeUndefined();
  expect(await readLiveWorkspaceKeyRef(undefined, 'ws')).toBeUndefined();
});

it.each(['meet_live_private', 'meet_room_voice'] as const)(
  'mints the managed platform token for %s even if an environment key exists',
  async (feature) => {
    const mintMeetLiveKeyToken = vi.fn().mockResolvedValue({
      status: 'ok',
      token: 'auth_tokens/fixture',
    });
    const resolveAiProvider = vi.fn().mockResolvedValue({
      status: 'ok',
      resolution: { platform: { state: 'active', keyRef: 'platform:1' } },
    });
    const env = {
      GOOGLE_GENERATIVE_AI_API_KEY: 'fixture-env',
      AI_PROVIDER_BROKER: {
        fetch: vi.fn(),
        resolveAiProvider,
        mintMeetLiveKeyToken,
      },
    };
    await expect(
      resolveLivePlatformAuth(env, 'payer', 'actor', feature)
    ).resolves.toEqual({ apiKey: 'auth_tokens/fixture', ephemeral: true });
    expect(mintMeetLiveKeyToken).toHaveBeenCalledWith({
      wsId: 'payer',
      actorId: 'actor',
      keyRef: 'platform:1',
      source: 'platform',
      feature,
    });
  }
);

it('refuses a missing Live broker when the Worker flag is on', async () => {
  await expect(
    resolveLivePlatformAuth(
      { AI_BYOK_ENABLED: 'true', GOOGLE_GENERATIVE_AI_API_KEY: 'fixture-env' },
      'payer',
      'actor',
      'meet_live_private'
    )
  ).rejects.toThrow('Live provider unavailable');
});

it('refuses an unresponsive Live workspace broker within the lookup deadline', async () => {
  vi.useFakeTimers();
  try {
    const pending = readLiveWorkspaceKeyRef(
      {
        fetch: vi.fn(),
        mintMeetLiveKeyToken: vi.fn(),
        resolveAiProvider: vi.fn(() => new Promise<never>(() => {})),
      },
      'ws'
    );
    const refusal = expect(pending).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(5_000);
    await refusal;
  } finally {
    vi.useRealTimers();
  }
});
