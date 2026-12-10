import { WorkerEntrypoint } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';
import { fakeDb, USER, WS } from './ai-provider/broker-test-fixtures';
import { createDb } from './db';
import { type Env, WebAiKeyRevocation } from './worker';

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
vi.mock('./db', async (original) => ({
  ...(await original<typeof import('./db')>()),
  createDb: vi.fn(),
}));

describe('the revoke-only entrypoint', () => {
  // RPC reaches a class's prototype methods, own and inherited.
  it('exposes revoke and nothing else', () => {
    expect(
      Object.getOwnPropertyNames(WebAiKeyRevocation.prototype).sort()
    ).toEqual(['constructor', 'revokeAiProviderKey']);
    expect(Object.getPrototypeOf(WebAiKeyRevocation.prototype)).toBe(
      WorkerEntrypoint.prototype
    );
  });

  it('revokes as a user with BYOK off, whatever actor kind is sent', async () => {
    const { calls, db } = fakeDb({
      revoke_workspace_ai_provider_key: () => 'ok',
    });
    vi.mocked(createDb).mockReturnValue(db);
    const entrypoint = new WebAiKeyRevocation(
      {} as never,
      { AI_BYOK_ENABLED: 'false' } as unknown as Env
    );

    await expect(
      entrypoint.revokeAiProviderKey({
        actorKind: 'operator',
        actorUserId: USER,
        provider: 'openai',
        wsId: WS,
      })
    ).resolves.toEqual({ status: 'ok' });
    expect(calls).toEqual([
      {
        args: {
          p_actor_kind: 'user',
          p_actor_user_id: USER,
          p_provider: 'openai',
          p_ws_id: WS,
        },
        name: 'revoke_workspace_ai_provider_key',
      },
    ]);
  });
});
