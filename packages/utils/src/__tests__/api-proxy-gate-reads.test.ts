import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AbuseGuardBinding } from '../abuse-guard/client';
import { hashGuardValue } from '../abuse-guard/crypto';

vi.mock('../offline-download-guard', () => ({
  guardOfflineDownloadRequest: async () => null,
}));
vi.mock('../required-mfa-runtime', () => ({
  enforceRequiredMfaRequest: async () => null,
}));
vi.mock('../request-emoji-limit', () => ({
  validateRequestEmojiLimit: async () => null,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));

const IP = '203.0.113.40';
const PEPPER = 'synthetic-guard-pepper-0123456789-0123456789';
const ON = { ipBlockingEnabled: true, rateLimitsEnabled: true };
const TOGETHER = 'switches+block+trust+trust';

type Binding = AbuseGuardBinding['run'];
type Rpc = Parameters<Binding>[0];

/** What each guard call asked for, in order. */
let calls: string[];
let stored: Map<string, string>;
/** The first limit of every charge. */
let limits: number[];
/** Answers a call in place of the store; `undefined` leaves it to the store. */
type Answer = (name: string, rpc: Rpc) => Promise<unknown> | undefined;
let binding: AbuseGuardBinding & { answer: Answer };
let fromStore: ReturnType<typeof createStore>['read'];

const activeBlock = () =>
  JSON.stringify({
    id: 'block-1',
    level: 1,
    reason: 'manual',
    blockedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });

// A refusal can return before the trust read reaches its binding.
// Keep late calls with the store that started the request.
function createStore(names: Map<string, string>) {
  const calls: string[] = [];
  const stored = new Map<string, string>();
  const limits: number[] = [];

  function read(rpc: Rpc) {
    return {
      v: rpc.v,
      steps: rpc.steps.map(({ cmds }) => ({
        results: cmds.map((cmd) => {
          if (cmd.op === 'kv.get')
            return {
              op: cmd.op,
              v: stored.get(names.get(cmd.k) ?? 'trust') ?? null,
            };
          if (cmd.op !== 'win.hit') throw new Error(`Unexpected ${cmd.op}`);
          const resetAt = Date.now() + 60_000;
          limits.push(cmd.windows[0]!.limit);
          return {
            op: cmd.op,
            ok: true,
            resetAt,
            windows: cmd.windows.map(() => ({ remaining: 1, resetAt })),
          };
        }),
      })),
    };
  }

  const guard: AbuseGuardBinding & { answer: Answer } = {
    answer: () => undefined,
    async run(rpc) {
      const name = rpc.steps
        .flatMap(({ cmds }) => cmds)
        .map((cmd) =>
          cmd.op === 'kv.get' ? (names.get(cmd.k) ?? 'trust') : 'limit'
        )
        .join('+');
      calls.push(name);
      return (await guard.answer(name, rpc)) ?? read(rpc);
    },
  };

  return { calls, stored, limits, binding: guard, read };
}

const never = () => new Promise<unknown>(() => {});
const down = async () => ({ error: 'guard_unavailable' });

async function request(
  headers: Record<string, string> = { 'cf-connecting-ip': IP }
) {
  const { guardApiProxyRequest } = await import('../api-proxy-guard.js');
  return guardApiProxyRequest(
    new NextRequest('https://infra.test/api/v1/workspaces/ws-1/tasks', {
      headers,
    }),
    { prefixBase: 'proxy:infra:api' }
  );
}

/** Ordinary guard calls that time out one after another. */
async function timeOut(times: number) {
  const { selectAbuseGuard } = await import('../abuse-guard/select.js');
  const guard = selectAbuseGuard('proxy');
  if (guard.kind !== 'durable-object') throw new Error('guard not selected');
  const before = binding.answer;
  binding.answer = never;
  for (let i = 0; i < times; i += 1)
    await guard.client.get('synthetic').catch(() => {});
  binding.answer = before;
  calls.length = 0;
}

/** A refusal does not wait for trust: let that call arrive before going on. */
async function trustAsked() {
  await vi.waitFor(() => expect(calls).toContain('trust+trust'));
}

async function forgetSwitches() {
  const edge = await import('../abuse-protection/edge.js');
  edge.clearEdgeAbuseProtectionControlsCache();
  calls.length = 0;
}

async function breaker() {
  const holder = globalThis as unknown as Record<
    symbol,
    { breakers?: Map<string, { failures: number; openedAt: number | null }> }
  >;
  return holder[Symbol.for('tuturuuu.abuse-guard.runtime')]?.breakers?.get(
    'binding|proxy'
  );
}

function expectBlocked(response: Response | null) {
  expect(response?.status).toBe(429);
  expect(response?.headers.get('X-Proxy-Block-Reason')).toBe(
    'ip-already-blocked'
  );
  expect(calls.join()).not.toContain('limit');
}

// The gate, the block and trust code, the guard client and its circuit breaker
// are the real ones; only the binding to the guard Worker is replaced.
describe('proxy guard reads', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('API_PROXY_EDGE_TRUST_ENABLED', '1');
    vi.stubEnv('TRUSTED_PROXY', 'cloudflare');
    vi.stubEnv('UPSTASH_REDIS_REST_URL', undefined);
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', undefined);
    vi.stubEnv('ABUSE_GUARD_BACKEND', undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await installGuard();
  });

  async function installGuard() {
    const names = new Map([
      [
        await hashGuardValue(
          PEPPER,
          'k:proxy',
          'infrastructure:edge-abuse-protection-controls'
        ),
        'switches',
      ],
      [await hashGuardValue(PEPPER, 'k:proxy', `ip:blocked:${IP}`), 'block'],
    ]);
    ({ calls, stored, limits, binding, read: fromStore } = createStore(names));
    stored.set('switches', JSON.stringify(ON));
    const { configureAbuseGuardRuntime } =
      await import('../abuse-guard/select.js');
    configureAbuseGuardRuntime(null);
    configureAbuseGuardRuntime({
      binding,
      pepper: PEPPER,
      families: 'proxy',
      timeoutMs: '100',
    });
  }

  afterEach(async () => {
    const { configureAbuseGuardRuntime } =
      await import('../abuse-guard/select.js');
    configureAbuseGuardRuntime(null);
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('asks for the switches, block and trust in one call and limits last', async () => {
    expect(await request()).toBeNull();
    expect(calls).toEqual([TOGETHER, 'limit']);
  });

  it('looks up the block and trust as before while the switches are cached', async () => {
    await request();
    calls.length = 0;
    expect(await request()).toBeNull();
    expect(calls.slice(0, -1).sort()).toEqual(['block', 'trust+trust']);
    expect(calls.at(-1)).toBe('limit');
  });

  it('refuses a blocked address, whichever way the block was read', async () => {
    stored.set('block', activeBlock());
    expectBlocked(await request());
    expect(calls).toEqual([TOGETHER]);
    calls.length = 0;
    expectBlocked(await request());
    expect(calls).toContain('block');
  });

  it('refuses a blocked address when the trust lookup fails', async () => {
    stored.set('block', activeBlock());
    binding.answer = (name) => (name === 'block' ? undefined : down());
    expectBlocked(await request());
  });

  it('waits for a slow call and then refuses', async () => {
    stored.set('block', activeBlock());
    binding.answer = (name, rpc) =>
      name === TOGETHER
        ? new Promise((resolve) => {
            setTimeout(() => resolve(fromStore(rpc)), 40);
          })
        : undefined;
    expectBlocked(await request());
    expect(calls).toEqual([TOGETHER]);
  });

  it('starts over in order when the call fails, and still refuses', async () => {
    stored.set('block', activeBlock());
    binding.answer = (name) => (name === TOGETHER ? down() : undefined);
    expectBlocked(await request());
    expect(calls.slice(0, 2)).toEqual([TOGETHER, 'switches']);
    expect(calls).toContain('block');

    await trustAsked();
    stored.delete('block');
    await forgetSwitches();
    expect(await request()).toBeNull();
    expect(calls.slice(0, 2)).toEqual([TOGETHER, 'switches']);
    expect(calls.slice(2, -1).sort()).toEqual(['block', 'trust+trust']);
    expect(calls.at(-1)).toBe('limit');
  });

  it.each([
    ['is missing', (steps: unknown[]) => steps.toSpliced(1, 1)],
    [
      'is marked skipped',
      (steps: unknown[]) => steps.with(1, { skipped: true }),
    ],
    ['has no result', (steps: unknown[]) => steps.with(1, { results: [] })],
    [
      'has no value',
      (steps: unknown[]) => steps.with(1, { results: [{ op: 'kv.get' }] }),
    ],
  ])('looks the block up again when its answer %s', async (_, damage) => {
    stored.set('block', activeBlock());
    binding.answer = async (name, rpc) => {
      if (name !== TOGETHER) return undefined;
      const reply = fromStore(rpc);
      return { ...reply, steps: damage(reply.steps) };
    };
    expectBlocked(await request());
    expect(calls).toContain('block');
  });

  it('keeps both protections on when the switches cannot be read', async () => {
    stored.set('block', activeBlock());
    binding.answer = (name) => (name.includes('switches') ? down() : undefined);
    expectBlocked(await request());
    await trustAsked();
    stored.delete('block');
    await forgetSwitches();
    expect(await request()).toBeNull();
    expect(calls.at(-1)).toBe('limit');
  });

  it('still reaches the limiter when no lookup can be read', async () => {
    binding.answer = (name) => (name === 'limit' ? undefined : down());
    expect(await request()).toBeNull();
    expect(calls.at(-1)).toBe('limit');
  });

  it('ignores a block with blocking off and honours it once turned on', async () => {
    stored.set('block', activeBlock());
    stored.set('switches', JSON.stringify({ ...ON, ipBlockingEnabled: false }));
    expect(await request()).toBeNull();
    expect(calls).toEqual([TOGETHER, 'limit']);
    calls.length = 0;
    expect(await request()).toBeNull();
    expect(calls).not.toContain('block');
    stored.set('switches', JSON.stringify(ON));
    await forgetSwitches();
    expectBlocked(await request());
  });

  it('does not limit with limits off', async () => {
    stored.set('switches', JSON.stringify({ ...ON, rateLimitsEnabled: false }));
    expect(await request()).toBeNull();
    expect(calls).toEqual([TOGETHER]);
  });

  describe('with a guard that stalls', () => {
    beforeEach(() => {
      stored.set('block', activeBlock());
    });

    it('does not count the stalled call, and starts over', async () => {
      const failures: (number | undefined)[] = [];
      binding.answer = async (name) => {
        failures.push((await breaker())?.failures);
        return name === TOGETHER ? never() : undefined;
      };
      expectBlocked(await request());
      expect(calls.slice(0, 2)).toEqual([TOGETHER, 'switches']);
      expect(failures.slice(0, 2)).toEqual([0, 0]);
    });

    it('clears earlier failures when it answers, as every call does', async () => {
      await timeOut(2);
      expectBlocked(await request());
      expect(calls).toEqual([TOGETHER]);
      expect(await breaker()).toMatchObject({ failures: 0, openedAt: null });
    });

    it.each([
      ['with one request', 1, 0],
      ['with three requests at once', 3, 0],
      ['after two earlier timeouts', 1, 2],
    ])('refuses while trust hangs, %s', async (_, requests, timeouts) => {
      binding.answer = (name) => (name.includes('trust') ? never() : undefined);
      await timeOut(timeouts);
      expect((await breaker())?.failures ?? 0).toBe(timeouts);
      const responses = await Promise.all(
        Array.from({ length: requests }, () => request())
      );
      for (const response of responses) expectBlocked(response);
    });

    it('refuses with the first request after an outage while trust hangs', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      binding.answer = (name) => (name.includes('trust') ? never() : undefined);
      await timeOut(3);
      expect((await breaker())?.openedAt).not.toBeNull();
      await request();
      expect(calls).toEqual([]);

      vi.setSystemTime(Date.now() + 15_000);
      expectBlocked(await request());
      // The open circuit gets its trial from the switches, as before.
      expect(calls[0]).toBe('switches');
      expect(calls).not.toContain(TOGETHER);
      expect(await breaker()).toMatchObject({ openedAt: null });
    });

    it('refuses when all calls of the first one and a half timeouts are lost', async () => {
      const recovers = Date.now() + 150;
      binding.answer = () => (Date.now() < recovers ? never() : undefined);
      expectBlocked(await request());
      expect(calls.slice(0, 2)).toEqual([TOGETHER, 'switches']);
    });
  });

  it('never takes a trust value for a block when no block is asked for', async () => {
    // Deliver a late trust read after the next binding is ready.
    const { selectAbuseGuard } = await import('../abuse-guard/select.js');
    const previous = selectAbuseGuard('proxy');
    if (previous.kind !== 'durable-object')
      throw new Error('guard not selected');
    await installGuard();
    await previous.client.mget(['old-session', 'old-ip']);

    stored.set('trust', activeBlock());
    expect(
      await request({ cookie: 'sb-test-auth-token=synthetic' })
    ).toBeNull();
    expect(calls[0]).toBe('switches+trust');
    expect(calls).not.toContain('block');
  });

  it('ignores a malformed block but keeps the trust that came with it', async () => {
    expect(await request()).toBeNull();
    const plain = limits.at(-1)!;
    stored.set('block', '{"expiresAt":');
    stored.set('trust', '3');
    await forgetSwitches();
    expect(await request()).toBeNull();
    expect(calls).toEqual([TOGETHER, 'limit']);
    expect(limits.at(-1)!).toBeGreaterThan(plain);
  });

  it('asks for trust only when trust is in use', async () => {
    vi.stubEnv('API_PROXY_EDGE_TRUST_ENABLED', '0');
    expect(await request()).toBeNull();
    expect(calls).toEqual(['switches+block', 'limit']);
  });

  it('makes no guard call when the guard does not serve the proxy', async () => {
    const { configureAbuseGuardRuntime } =
      await import('../abuse-guard/select.js');
    configureAbuseGuardRuntime({
      binding,
      pepper: PEPPER,
      families: 'ratelimit',
    });
    expect(await request()).toBeNull();
    expect(calls).toEqual([]);
  });
});
