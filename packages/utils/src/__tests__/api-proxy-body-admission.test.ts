vi.mock('../required-mfa-runtime', () => ({
  enforceRequiredMfaRequest: async () => null,
}));

import { NextRequest } from 'next/server';
import type { ProxyRoutePolicy } from '../api-proxy-guard';

vi.mock('../offline-download-guard', () => ({
  guardOfflineDownloadRequest: async () => null,
}));

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  hitWindows: vi.fn(),
  limit: vi.fn(),
  ratelimitConfigs: [] as Array<{ limit: number; window: string }>,
  ratelimitPrefixes: [] as string[],
  redis: vi.fn(),
  extractIp: vi.fn(),
  isBlocked: vi.fn(),
  readAbuseProtectionControls: vi.fn(),
  validateEmoji: vi.fn(),
  getTrustEntries: vi.fn(),
  hasAppealRelief: vi.fn(),
}));

vi.mock('../abuse-guard/select', () => ({
  selectAbuseGuard: (family: string) => mocks.select(family),
}));

vi.mock('@upstash/ratelimit', () => {
  class MockRatelimit {
    prefix: string;

    static slidingWindow(limit: number, window: string) {
      mocks.ratelimitConfigs.push({ limit, window });
      return { limit, window };
    }

    constructor(config: { prefix: string }) {
      this.prefix = config.prefix;
      mocks.ratelimitPrefixes.push(config.prefix);
    }

    limit(ip: string) {
      return mocks.limit(ip);
    }
  }

  return { Ratelimit: MockRatelimit };
});

vi.mock('@upstash/redis', () => ({
  Redis: class MockRedis {
    static fromEnv() {
      return mocks.redis();
    }

    constructor(config: unknown) {
      mocks.redis(config);
    }
  },
}));

vi.mock('../abuse-protection/edge', () => ({
  extractIPFromRequest: (headers: Headers) => mocks.extractIp(headers),
  isIPBlockedEdge: (ip: string) => mocks.isBlocked(ip),
  readEdgeAbuseProtectionControls: () => mocks.readAbuseProtectionControls(),
}));

vi.mock('../abuse-protection/edge-trust', () => ({
  getCachedTrustEntries: (keys: string[]) => mocks.getTrustEntries(keys),
  hasCachedIpBlockAppealRelief: (sessionKey: string, ipKey: string) =>
    mocks.hasAppealRelief(sessionKey, ipKey),
}));

vi.mock('../request-emoji-limit', () => ({
  validateRequestEmojiLimit: (
    req: NextRequest,
    options?: {
      allowDescriptionYjsState?: boolean;
      skipValidationForFields?: string[];
    }
  ) => mocks.validateEmoji(req, options),
}));

const FEEDBACK_BYTES = 2_850_000;
const limitedPolicies: ProxyRoutePolicy[] = [
  {
    key: 'body-admission-test',
    matches: () => true,
    rateLimits: {
      get: [],
      mutate: [{ duration: '1 m', limit: 1, window: 'minute' }],
    },
  },
];

/** A request whose body source records every pull from the proxy. */
function streamedRequest(pathname: string, bytes: number, length?: string) {
  const pull = vi.fn((controller: ReadableStreamDefaultController) => {
    controller.enqueue(new Uint8Array(bytes));
    controller.close();
  });
  const body = new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 });
  const req = new NextRequest(`http://localhost${pathname}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(length === undefined ? {} : { 'content-length': length }),
    },
    body,
    duplex: 'half',
  } as ConstructorParameters<typeof NextRequest>[1]);
  return { req, pull };
}

describe('guardApiProxyRequest body reads after admission', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    for (const mock of Object.values(mocks)) {
      if (typeof mock === 'function' && 'mockReset' in mock) mock.mockReset();
    }
    mocks.select.mockReturnValue({
      kind: 'durable-object',
      client: { hitWindows: mocks.hitWindows },
    });
    mocks.extractIp.mockReturnValue('1.2.3.4');
    mocks.isBlocked.mockResolvedValue(null);
    mocks.validateEmoji.mockResolvedValue(null);
    mocks.getTrustEntries.mockResolvedValue(new Map());
    mocks.hasAppealRelief.mockResolvedValue(false);
    mocks.readAbuseProtectionControls.mockResolvedValue({
      ipBlockingEnabled: true,
      rateLimitsEnabled: true,
      updatedAt: null,
      updatedBy: null,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function guard(req: NextRequest, maxPayloadBytes?: number) {
    const { guardApiProxyRequest } = await import('../api-proxy-guard.js');
    return guardApiProxyRequest(req, {
      prefixBase: 'proxy:test:api',
      routePolicies: limitedPolicies,
      maxPayloadBytes,
    });
  }

  function denyWindow() {
    const resetAt = Date.now() + 30_000;
    mocks.hitWindows.mockResolvedValue({
      ok: false,
      resetAt,
      subjectIndex: 0,
      windows: [{ remaining: 0, resetAt }],
    });
  }

  it('returns 429 for a limited caller without reading a large body', async () => {
    denyWindow();
    for (const path of ['/api/v1/tasks', '/api/v1/product-feedback']) {
      const { req, pull } = streamedRequest(path, 400_000, '400000');
      const response = await guard(req, FEEDBACK_BYTES);
      expect(response?.status).toBe(429);
      expect(pull).not.toHaveBeenCalled();
      expect(req.bodyUsed).toBe(false);
    }
    expect(mocks.validateEmoji).not.toHaveBeenCalled();
  });

  it('rejects a declared oversized length with 413 before admission, unread', async () => {
    const { req, pull } = streamedRequest(
      '/api/v1/product-feedback',
      16,
      String(FEEDBACK_BYTES + 1)
    );
    const response = await guard(req, FEEDBACK_BYTES);
    expect(response?.status).toBe(413);
    expect(pull).not.toHaveBeenCalled();
    expect(mocks.hitWindows).not.toHaveBeenCalled();

    const malformed = streamedRequest('/api/v1/product-feedback', 16, '1e9');
    expect((await guard(malformed.req, FEEDBACK_BYTES))?.status).toBe(413);
    expect(malformed.pull).not.toHaveBeenCalled();
  });

  it('leaves an admitted feedback body to the handler, even when the proxy store is down', async () => {
    mocks.hitWindows.mockRejectedValue(new Error('store unavailable'));
    const { req, pull } = streamedRequest(
      '/api/v1/product-feedback',
      FEEDBACK_BYTES + 1
    );
    expect(await guard(req, FEEDBACK_BYTES)).toBeNull();
    expect(pull).not.toHaveBeenCalled();
    expect(mocks.validateEmoji).not.toHaveBeenCalled();
    // The handler still owns the stream and its own bounded read.
    expect((await req.arrayBuffer()).byteLength).toBe(FEEDBACK_BYTES + 1);
  });

  it('streams an undeclared oversized body only after admission on other routes', async () => {
    mocks.hitWindows.mockResolvedValue({
      ok: true,
      remaining: 0,
      resetAt: Date.now() + 60_000,
    });
    const { req, pull } = streamedRequest('/api/v1/tasks', 600_000);
    expect((await guard(req))?.status).toBe(413);
    expect(mocks.hitWindows).toHaveBeenCalledTimes(1);
    expect(pull).toHaveBeenCalled();
  });
});
