import { AI_BROKER_HEADERS } from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { brokerFetch } from './broker';
import {
  env,
  fakeDb,
  KEY,
  payloadRow,
  SECRET,
  USER,
  WS,
} from './broker-test-fixtures';
import {
  saveWorkspaceAiProviderKey,
  testWorkspaceAiProviderKey,
} from './manage';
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

const expiry = Date.parse(env.AI_BYOK_ALLOWLIST_EXPIRES_AT);
let clock = 0;
/** Ends the grant, as time passing during an awaited call would. */
const expire = () => {
  clock = expiry;
};

beforeEach(() => {
  clock = expiry - 60_000;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  vi.mocked(resolvePlatform).mockResolvedValue({
    state: 'active',
    keyRef: 'platform:1',
  });
});
afterEach(() => vi.restoreAllMocks());

function brokerRequest(group: 'chat' | 'meet', feature: string) {
  return new Request('https://api.openai.com/v1/chat/completions', {
    body: '{}',
    headers: {
      [AI_BROKER_HEADERS.provider]: 'openai',
      [AI_BROKER_HEADERS.actor]: USER,
      [AI_BROKER_HEADERS.feature]: feature,
      [AI_BROKER_HEADERS.group]: group,
      [AI_BROKER_HEADERS.source]: 'workspace',
      [AI_BROKER_HEADERS.keyRef]: `${SECRET}:2`,
      [AI_BROKER_HEADERS.wsId]: WS,
    },
    method: 'POST',
  });
}

const meta = {
  enabled_groups: ['chat'],
  secret_id: SECRET,
  status: 'active',
  value_rev: 2,
};

describe('broker dispatch', () => {
  it('sends while the grant still holds after admission', async () => {
    const row = await payloadRow();
    const { db } = fakeDb({
      get_workspace_ai_provider_key_payload: () => [row],
    });
    const upstream = vi.fn(async () => new Response('{}'));
    const response = await brokerFetch(
      { db, env, upstream },
      'web',
      brokerRequest('chat', 'chat')
    );
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledOnce();
  });

  it.each([
    'get_workspace_ai_provider_key_payload',
    'admit_workspace_ai_provider_key_use',
  ])('sends nothing when the grant ends during %s', async (slow) => {
    const row = await payloadRow();
    const { db } = fakeDb({
      get_workspace_ai_provider_key_payload: () => {
        if (slow === 'get_workspace_ai_provider_key_payload') expire();
        return [row];
      },
      admit_workspace_ai_provider_key_use: () => {
        if (slow === 'admit_workspace_ai_provider_key_use') expire();
        return 'admitted';
      },
    });
    const upstream = vi.fn();
    const response = await brokerFetch(
      { db, env, upstream },
      'web',
      brokerRequest('chat', 'chat')
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      code: 'invalid_request',
      dispatch: 'not_sent',
    });
    expect(upstream).not.toHaveBeenCalled();
  });

  it('sends nothing when the grant ends during the Meet send fence', async () => {
    const row = await payloadRow('active', ['meet']);
    const { db } = fakeDb({
      get_workspace_ai_provider_key_payload: () => [row],
    });
    const upstream = vi.fn();
    const check = vi.fn(async () => {
      expire();
      return true;
    });
    const response = await brokerFetch(
      { db, env, upstream },
      'meet',
      brokerRequest('meet', 'meet_private_chat'),
      // The fence itself stays open past the grant.
      { check, deadline: expiry + 60_000 }
    );
    expect(check).toHaveBeenCalledOnce();
    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('skips the key recheck when the grant ends during its admission', async () => {
    const row = await payloadRow();
    const { calls, db } = fakeDb({
      get_workspace_ai_provider_key_payload: () => [row],
      begin_workspace_ai_provider_key_test: () => {
        expire();
        return true;
      },
    });
    const verify = vi.fn(async () => 'rejected' as const);
    const upstream = vi.fn(async () => new Response('{}', { status: 403 }));
    const response = await brokerFetch(
      { db, env, upstream, verify },
      'web',
      brokerRequest('chat', 'chat')
    );
    expect(response.status).toBe(403);
    expect(verify).not.toHaveBeenCalled();
    expect(calls.map(({ name }) => name)).not.toContain(
      'set_workspace_ai_provider_key_status'
    );
  });
});

describe('Meet Live token mint', () => {
  const input = {
    actorId: USER,
    feature: 'meet_room_voice' as const,
    keyRef: `${SECRET}:2`,
    wsId: WS,
  };
  const googleRow = () =>
    payloadRow('active', ['meet'], 'AI_PROVIDER_KEY:google');

  async function mintedWindow(remainingMs: number, source?: 'platform') {
    clock = expiry - remainingMs;
    const row = await googleRow();
    const { db } = fakeDb({
      get_workspace_ai_provider_key_payload: () => [row],
    });
    vi.mocked(withPlatformKey).mockImplementation(async (_, __, ___, mint) =>
      mint(KEY)
    );
    let body: { expireTime: string; newSessionExpireTime: string } | undefined;
    const upstream = vi.fn<typeof fetch>(async (request, init) => {
      body = (await new Request(request, init).json()) as typeof body;
      return Response.json({ name: 'auth_tokens/test-live' });
    });
    await expect(
      mintMeetLiveKeyToken(
        { db, env, upstream },
        { ...input, ...(source ? { source } : {}) }
      )
    ).resolves.toMatchObject({ status: 'ok' });
    return {
      expire: Date.parse(body!.expireTime),
      newSession: Date.parse(body!.newSessionExpireTime),
    };
  }

  it.each([
    'get_workspace_ai_provider_key_payload',
    'admit_workspace_ai_provider_key_use',
  ])('mints nothing when the grant ends during %s', async (slow) => {
    const row = await googleRow();
    const { db } = fakeDb({
      get_workspace_ai_provider_key_payload: () => {
        if (slow === 'get_workspace_ai_provider_key_payload') expire();
        return [row];
      },
      admit_workspace_ai_provider_key_use: () => {
        if (slow === 'admit_workspace_ai_provider_key_use') expire();
        return 'admitted';
      },
    });
    const upstream = vi.fn();
    await expect(
      mintMeetLiveKeyToken({ db, env, upstream }, input)
    ).resolves.toEqual({ status: 'unavailable' });
    expect(upstream).not.toHaveBeenCalled();
  });

  it('ends both token windows with the grant', async () => {
    await expect(mintedWindow(10_000)).resolves.toEqual({
      expire: expiry,
      newSession: expiry,
    });
  });

  it('clamps only the window that would outlast the grant', async () => {
    await expect(mintedWindow(60_000)).resolves.toEqual({
      expire: expiry,
      newSession: expiry - 30_000,
    });
  });

  it('leaves a platform token on its normal windows', async () => {
    await expect(mintedWindow(10_000, 'platform')).resolves.toEqual({
      expire: expiry - 10_000 + 5 * 60_000,
      newSession: expiry - 10_000 + 30_000,
    });
  });
});

describe('key management probes', () => {
  it.each([
    'begin_workspace_ai_provider_key_save',
    'get_workspace_secret_credential',
  ])('saves nothing when the grant ends during %s', async (slow) => {
    const { calls, db } = fakeDb({
      begin_workspace_ai_provider_key_save: () => {
        if (slow === 'begin_workspace_ai_provider_key_save') expire();
        return true;
      },
      get_workspace_secret_credential: () => {
        if (slow === 'get_workspace_secret_credential') expire();
        return [];
      },
    });
    const verify = vi.fn(async () => 'success' as const);
    await expect(
      saveWorkspaceAiProviderKey(
        { db, env, verify },
        {
          actorUserId: USER,
          apiKey: KEY,
          provider: 'openai',
          requestId: '39120000-0000-4000-8000-0000000000e1',
          wsId: WS,
        }
      )
    ).resolves.toEqual({ status: 'forbidden' });
    expect(verify).not.toHaveBeenCalled();
    expect(calls.map(({ name }) => name)).not.toContain(
      'put_workspace_ai_provider_key'
    );
  });

  it.each([
    'begin_workspace_ai_provider_key_test',
    'get_workspace_ai_provider_key_payload',
  ])('tests nothing when the grant ends during %s', async (slow) => {
    const row = await payloadRow();
    const { calls, db } = fakeDb({
      get_workspace_ai_provider_key: () => [meta],
      begin_workspace_ai_provider_key_test: () => {
        if (slow === 'begin_workspace_ai_provider_key_test') expire();
        return true;
      },
      get_workspace_ai_provider_key_payload: () => {
        if (slow === 'get_workspace_ai_provider_key_payload') expire();
        return [row];
      },
    });
    const verify = vi.fn(async () => 'success' as const);
    await expect(
      testWorkspaceAiProviderKey(
        { db, env, verify },
        { actorUserId: USER, provider: 'openai', wsId: WS }
      )
    ).resolves.toEqual({ status: 'forbidden' });
    expect(verify).not.toHaveBeenCalled();
    expect(calls.map(({ name }) => name)).not.toContain(
      'set_workspace_ai_provider_key_status'
    );
  });
});
