import { AI_BROKER_HEADERS } from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Env, WebSecrets } from '../worker';
import { brokerFetch, resolveAiProvider } from './broker';
import {
  COHORT_PEER,
  env,
  fakeDb,
  rolloutTestTime,
  SECRET,
  USER,
  WS,
} from './broker-test-fixtures';
import {
  saveWorkspaceAiProviderKey,
  testWorkspaceAiProviderKey,
} from './manage';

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
vi.mock('cloudflare:workers', () => ({
  WorkerEntrypoint: class {
    readonly ctx: unknown;
    readonly env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));
vi.mock('./manage', async (original) => ({
  ...(await original<typeof import('./manage')>()),
  saveWorkspaceAiProviderKey: vi.fn(async () => ({ status: 'invalid' })),
  testWorkspaceAiProviderKey: vi.fn(async () => ({ status: 'invalid' })),
}));
vi.mock('./platform', async (original) => ({
  ...(await original<typeof import('./platform')>()),
  resolvePlatform: vi.fn(async () => ({ state: 'unmanaged' })),
}));

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(rolloutTestTime);
  vi.mocked(saveWorkspaceAiProviderKey).mockClear();
  vi.mocked(testWorkspaceAiProviderKey).mockClear();
});
afterEach(() => vi.restoreAllMocks());

// Each configured list still names the requesting workspace, and the grant is
// unexpired at the frozen time: only the cohort pin can refuse it.
const drifted = [
  ['the approved size with another member', `${WS},${USER}`],
  ['one workspace', WS],
  ['three workspaces', `${WS},${COHORT_PEER},${USER}`],
] as const;

function webSecrets(allowlist: string) {
  return new WebSecrets(
    {} as never,
    {
      ...env,
      AI_BYOK_WORKSPACE_ALLOWLIST: allowlist,
      SUPABASE_SECRET_KEY: 'fixture-service-key',
      SUPABASE_URL: 'https://database.example.test',
    } as unknown as Env
  );
}

const save = {
  actorUserId: USER,
  apiKey: 'fixture-provider-key-0001',
  provider: 'openai' as const,
  requestId: SECRET,
  wsId: WS,
};
const probe = { actorUserId: USER, provider: 'openai' as const, wsId: WS };

describe('the secrets Worker cohort gate', () => {
  it('passes save and test through for the approved cohort', async () => {
    const worker = webSecrets(env.AI_BYOK_WORKSPACE_ALLOWLIST);
    await worker.saveAiProviderKey(save);
    await worker.testAiProviderKey(probe);
    expect(saveWorkspaceAiProviderKey).toHaveBeenCalledOnce();
    expect(testWorkspaceAiProviderKey).toHaveBeenCalledOnce();
  });

  it.each(drifted)(
    'refuses save and test when the allowlist holds %s',
    async (_, allowlist) => {
      const worker = webSecrets(allowlist);
      expect(await worker.saveAiProviderKey(save)).toEqual({
        status: 'forbidden',
      });
      expect(await worker.testAiProviderKey(probe)).toEqual({
        status: 'forbidden',
      });
      expect(saveWorkspaceAiProviderKey).not.toHaveBeenCalled();
      expect(testWorkspaceAiProviderKey).not.toHaveBeenCalled();
    }
  );

  it.each(drifted)(
    'resolves no workspace key when the allowlist holds %s',
    async (_, allowlist) => {
      const { calls, db } = fakeDb({});
      await expect(
        resolveAiProvider(
          { db, env: { ...env, AI_BYOK_WORKSPACE_ALLOWLIST: allowlist } },
          'web',
          { group: 'chat', provider: 'openai', workspaceKeys: true, wsId: WS }
        )
      ).resolves.toEqual({
        resolution: { platform: { state: 'unmanaged' }, workspace: null },
        status: 'ok',
      });
      expect(calls).toEqual([]);
    }
  );

  it.each(drifted)(
    'dispatches nothing when the allowlist holds %s',
    async (_, allowlist) => {
      const { calls, db } = fakeDb({});
      const upstream = vi.fn();
      const response = await brokerFetch(
        {
          db,
          env: { ...env, AI_BYOK_WORKSPACE_ALLOWLIST: allowlist },
          upstream,
        },
        'web',
        new Request('https://api.openai.com/v1/chat/completions', {
          body: '{}',
          headers: {
            [AI_BROKER_HEADERS.provider]: 'openai',
            [AI_BROKER_HEADERS.actor]: USER,
            [AI_BROKER_HEADERS.feature]: 'chat',
            [AI_BROKER_HEADERS.group]: 'chat',
            [AI_BROKER_HEADERS.source]: 'workspace',
            [AI_BROKER_HEADERS.keyRef]: `${SECRET}:2`,
            [AI_BROKER_HEADERS.wsId]: WS,
          },
          method: 'POST',
        })
      );
      expect(response.status).toBe(400);
      expect(calls).toEqual([]);
      expect(upstream).not.toHaveBeenCalled();
    }
  );
});
