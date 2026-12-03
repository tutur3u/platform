import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TuturuuuUserClient } from '../platform';
import { GuestVerificationAdminClient } from '../platform-guest-verification';
import {
  GUEST_VERIFICATION_EXIT,
  parseGuestVerificationDuration,
  runGuestVerificationCommand,
} from './guest-verification';

const WS_ID = '11111111-1111-4111-8111-111111111111';
const ROOM_ID = '22222222-2222-4222-8222-222222222222';
const STAFF_ID = '33333333-3333-4333-8333-333333333333';

function fakeClient() {
  return {
    getClientOptions: () => ({ baseUrl: 'https://tuturuuu.com' }),
  } as unknown as TuturuuuUserClient;
}

describe('ttr guest-verification CLI', () => {
  afterEach(() => {
    process.exitCode = undefined;
  });

  it('parses --for durations within 5m..24h', () => {
    expect(parseGuestVerificationDuration('5m')).toBe(300);
    expect(parseGuestVerificationDuration('2h')).toBe(7200);
    expect(parseGuestVerificationDuration('24h')).toBe(86400);
    expect(() => parseGuestVerificationDuration('1m')).toThrow();
    expect(() => parseGuestVerificationDuration('25h')).toThrow();
  });

  it('disables and re-enables guest verification with default 2h TTL and audit output', async () => {
    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        action?: string;
      };
      if (body.action === 'disable') {
        return Response.json(
          {
            ok: true,
            verificationRequired: false,
            override: {
              id: '44444444-4444-4444-8444-444444444444',
              product: 'meet',
              scope: 'room',
              scopeId: ROOM_ID,
              reason: 'B3 live guest check',
              createdBy: STAFF_ID,
              createdByEmail: 'alice@tuturuuu.com',
              createdAt: '2026-11-29T10:00:00.000Z',
              expiresAt: '2026-11-29T12:00:00.000Z',
              revokedAt: null,
              revokedBy: null,
              revokeReason: null,
              active: true,
              status: 'active',
            },
            audit: {
              id: 1,
              occurredAt: '2026-11-29T10:00:00.000Z',
              action: 'disable',
              product: 'meet',
              scope: 'room',
              scopeId: ROOM_ID,
              overrideId: '44444444-4444-4444-8444-444444444444',
              actorUserId: STAFF_ID,
              actorEmail: 'alice@tuturuuu.com',
              reason: 'B3 live guest check',
              expiresAt: '2026-11-29T12:00:00.000Z',
              client: 'cli',
            },
          },
          { status: 201 }
        );
      }
      return Response.json({
        ok: true,
        verificationRequired: true,
        revokedCount: 1,
        audit: {
          id: 2,
          occurredAt: '2026-11-29T10:20:00.000Z',
          action: 'enable',
          product: 'meet',
          scope: 'room',
          scopeId: ROOM_ID,
          overrideId: '44444444-4444-4444-8444-444444444444',
          actorUserId: STAFF_ID,
          actorEmail: 'alice@tuturuuu.com',
          reason: 'Done',
          expiresAt: null,
          client: 'cli',
        },
      });
    });

    const api = new GuestVerificationAdminClient({
      baseUrl: 'https://infra.tuturuuu.com',
      fetch: fetchMock as unknown as typeof fetch,
    });

    const out: string[] = [];
    await runGuestVerificationCommand({
      api,
      client: fakeClient(),
      flags: {
        product: 'meet',
        room: ROOM_ID,
        reason: 'B3 live guest check',
      },
      json: true,
      out: (line) => out.push(line),
      positionals: ['disable'],
    });
    expect(process.exitCode).toBeUndefined();
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      action: 'disable',
      product: 'meet',
      scope: 'room',
      scopeId: ROOM_ID,
      ttlSeconds: 7200,
      reason: 'B3 live guest check',
      client: 'cli',
    });

    await runGuestVerificationCommand({
      api,
      client: fakeClient(),
      flags: {
        product: 'meet',
        room: ROOM_ID,
        reason: 'Done',
      },
      json: false,
      out: (line) => out.push(line),
      positionals: ['enable'],
    });
    expect(out.join('')).toContain('Re-enabled guest verification for meet');
  });

  it('rejects conflicting scopes and maps 403 to forbidden exit code', async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ error: 'Forbidden' }, { status: 403 })
    );
    const api = new GuestVerificationAdminClient({
      baseUrl: 'https://infra.tuturuuu.com',
      fetch: fetchMock as unknown as typeof fetch,
    });

    const out1: string[] = [];
    await runGuestVerificationCommand({
      api,
      client: fakeClient(),
      flags: {
        product: 'meet',
        ws: WS_ID,
        room: ROOM_ID,
        reason: 'Both scopes',
      },
      json: true,
      out: (line) => out1.push(line),
      positionals: ['disable'],
    });
    expect(process.exitCode).toBe(GUEST_VERIFICATION_EXIT.usage);
    expect(fetchMock).not.toHaveBeenCalled();

    process.exitCode = undefined;
    const out2: string[] = [];
    await runGuestVerificationCommand({
      api,
      client: fakeClient(),
      flags: {
        product: 'meet',
        reason: 'Non-staff attempt',
      },
      json: true,
      out: (line) => out2.push(line),
      positionals: ['disable'],
    });
    expect(process.exitCode).toBe(GUEST_VERIFICATION_EXIT.forbidden);
  });

  it('routes ttr guest-verification status|disable|enable through runCli with stripped positionals', async () => {
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const href = String(url);
      if ((init?.method ?? 'GET') === 'GET') {
        expect(href).toContain('/api/v1/infrastructure/guest-verification');
        expect(href).toContain('product=meet');
        return Response.json({
          evaluatedAt: '2026-12-03T03:00:00.000Z',
          overrides: [],
          audit: [],
        });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        action?: string;
      };
      if (body.action === 'disable') {
        return Response.json(
          {
            ok: true,
            verificationRequired: false,
            override: {
              id: '44444444-4444-4444-8444-444444444444',
              product: 'meet',
              scope: 'room',
              scopeId: ROOM_ID,
              reason: 'Venue NAT fallback',
              createdBy: STAFF_ID,
              createdByEmail: 'alice@tuturuuu.com',
              createdAt: '2026-12-03T03:00:00.000Z',
              expiresAt: '2026-12-03T05:00:00.000Z',
              revokedAt: null,
              revokedBy: null,
              revokeReason: null,
              active: true,
              status: 'active',
            },
            audit: {
              id: 1,
              occurredAt: '2026-12-03T03:00:00.000Z',
              action: 'disable',
              product: 'meet',
              scope: 'room',
              scopeId: ROOM_ID,
              overrideId: '44444444-4444-4444-8444-444444444444',
              actorUserId: STAFF_ID,
              actorEmail: 'alice@tuturuuu.com',
              reason: 'Venue NAT fallback',
              expiresAt: '2026-12-03T05:00:00.000Z',
              client: 'cli',
            },
          },
          { status: 201 }
        );
      }
      return Response.json({
        ok: true,
        verificationRequired: true,
        revokedCount: 1,
        audit: {
          id: 2,
          occurredAt: '2026-12-03T03:10:00.000Z',
          action: 'enable',
          product: 'meet',
          scope: 'room',
          scopeId: ROOM_ID,
          overrideId: '44444444-4444-4444-8444-444444444444',
          actorUserId: STAFF_ID,
          actorEmail: 'alice@tuturuuu.com',
          reason: 'Resolved',
          expiresAt: null,
          client: 'cli',
        },
      });
    });

    const originalFetch = globalThis.fetch;
    const stdoutSpy = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'ttr-gv-router-'));
    const cfgPath = join(dir, 'config.json');
    writeFileSync(
      cfgPath,
      JSON.stringify({
        baseUrl: 'https://tuturuuu.com',
        currentWorkspaceId: WS_ID,
        session: {
          accessToken: 'test-token',
          refreshToken: 'test-refresh',
          expiresAt: Math.floor(Date.now() / 1000) + 3600,
        },
      })
    );
    const prevCfg = process.env.TUTURUUU_CONFIG_PATH;
    process.env.TUTURUUU_CONFIG_PATH = cfgPath;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      const { runCli } = await import('./commands');
      await runCli([
        'guest-verification',
        'status',
        '--product',
        'meet',
        '--json',
        '--no-update-check',
      ]);
      expect(process.exitCode).toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await runCli([
        'guest-verification',
        'disable',
        '--product',
        'meet',
        '--room',
        ROOM_ID,
        '--reason',
        'Venue NAT fallback',
        '--json',
        '--no-update-check',
      ]);
      expect(process.exitCode).toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(2);

      await runCli([
        'guest-verification',
        'enable',
        '--product',
        'meet',
        '--room',
        ROOM_ID,
        '--reason',
        'Resolved',
        '--json',
        '--no-update-check',
      ]);
      expect(process.exitCode).toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      globalThis.fetch = originalFetch;
      stdoutSpy.mockRestore();
      if (prevCfg === undefined) delete process.env.TUTURUUU_CONFIG_PATH;
      else process.env.TUTURUUU_CONFIG_PATH = prevCfg;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
