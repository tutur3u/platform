import { describe, expect, it, vi } from 'vitest';
import { assessMeetGuestUnverifiedJoin } from './guest-unverified-risk';

vi.mock('./guest-event-network', () => ({
  meetEventNetworkAllowed: vi.fn(async () => true),
}));
vi.mock('@tuturuuu/utils/abuse-protection/reputation', () => ({
  applyRateLimitDecision: (
    max: number,
    decision: { trustMultiplier: number }
  ) => Math.max(1, Math.floor(max * decision.trustMultiplier)),
  recordAbuseActivitySignal: vi.fn(),
  resolveAbuseRiskDecision: vi.fn(),
}));

const meetingId = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const subjects = [{ subject_key: 'ip:203.0.113.4', subject_type: 'ip' }];

function decision(tier: string, trustMultiplier = 1) {
  return {
    confidenceScore: 40,
    decisionSource: 'heuristic',
    reasons: [],
    riskScore: 50,
    subjectKey: 'ip:203.0.113.4',
    subjects,
    tier,
    trustMultiplier,
  } as never;
}

const SAFARI =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const request = (userAgent: string | null = SAFARI) =>
  new Request('https://meet.test/api/meet-call/x/guest', {
    method: 'POST',
    headers: userAgent ? { 'user-agent': userAgent } : {},
  });

describe('assessMeetGuestUnverifiedJoin', () => {
  it('scores the request as an anonymous mutation and records it', async () => {
    const resolve = vi.fn().mockResolvedValue(decision('standard'));
    const record = vi.fn().mockResolvedValue(undefined);
    await expect(
      assessMeetGuestUnverifiedJoin(
        request(),
        { meetingId, network: '203.0.113.4' },
        { resolve, record }
      )
    ).resolves.toMatchObject({ allowed: true, networkLimit: 3 });
    expect(resolve).toHaveBeenCalledWith(
      expect.objectContaining({
        authKind: 'temp',
        ipAddress: '203.0.113.4',
        isRead: false,
        method: 'POST',
      })
    );
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        reasonCode: 'meet_guest_unverified_join',
        signalType: 'challenge_issued',
        subjects,
      })
    );
  });

  it.each(['restricted', 'challenge_required'])(
    'refuses the %s tier and records a failed challenge',
    async (tier) => {
      const record = vi.fn().mockResolvedValue(undefined);
      const result = await assessMeetGuestUnverifiedJoin(
        request(),
        { meetingId, network: '203.0.113.4' },
        { resolve: vi.fn().mockResolvedValue(decision(tier)), record }
      );
      expect(result.allowed).toBe(false);
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({
          reasonCode: 'meet_guest_unverified_refused',
          signalType: 'challenge_failed',
        })
      );
    }
  );

  it.each([
    ['restricted', 0.25, 1],
    ['restricted', 1, 1],
    ['challenge_required', 0.5, 1],
    ['challenge_required', 1, 3],
  ])(
    'keeps a %s subject a lobby-only budget and records it as held',
    async (tier, trustMultiplier, networkLimit) => {
      const record = vi.fn().mockResolvedValue(undefined);
      const result = await assessMeetGuestUnverifiedJoin(
        request(),
        { meetingId, network: '203.0.113.4', hostAdmissionFallback: true },
        {
          resolve: vi.fn().mockResolvedValue(decision(tier, trustMultiplier)),
          record,
        }
      );
      expect(result).toMatchObject({
        allowed: false,
        hostAdmission: { networkLimit },
      });
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({
          metadata: { meetingId, refused: true, hostAdmissionOnly: true },
          reasonCode: 'meet_guest_unverified_host_admission_only',
          riskTier: tier,
          signalType: 'challenge_issued',
        })
      );
    }
  );

  it('shrinks the network budget for watched subjects', async () => {
    const result = await assessMeetGuestUnverifiedJoin(
      request(),
      { meetingId, network: '203.0.113.4' },
      {
        resolve: vi.fn().mockResolvedValue(decision('watch', 0.5)),
        record: vi.fn().mockResolvedValue(undefined),
      }
    );
    expect(result).toMatchObject({ allowed: true, networkLimit: 1 });
  });

  it('never grows the budget for trusted subjects', async () => {
    const result = await assessMeetGuestUnverifiedJoin(
      request(),
      { meetingId, network: '203.0.113.4' },
      {
        resolve: vi.fn().mockResolvedValue(decision('trusted', 4)),
        record: vi.fn().mockResolvedValue(undefined),
      }
    );
    expect(result).toMatchObject({ allowed: true, networkLimit: 3 });
  });

  it('keeps the base budget when the reputation store is unreachable', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const record = vi.fn();
    const result = await assessMeetGuestUnverifiedJoin(
      request(),
      { meetingId, network: '203.0.113.4' },
      { resolve: vi.fn().mockRejectedValue(new Error('down')), record }
    );
    expect(result).toEqual({
      allowed: true,
      decision: null,
      networkLimit: 3,
    });
    expect(record).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('hard blocks in an ordinary room', () => {
  const hostOnly = { meetingId, network: '203.0.113.4' } as const;
  it.each([
    ['a scripted client', 'curl/8.4.0'],
    ['a missing user agent', null],
  ])('refuses %s with no lobby budget', async (_label, userAgent) => {
    const record = vi.fn().mockResolvedValue(undefined);
    await expect(
      assessMeetGuestUnverifiedJoin(
        request(userAgent),
        { ...hostOnly, hostAdmissionFallback: true },
        {
          eventNetworkAllowed: async () => true,
          resolve: vi.fn().mockResolvedValue(decision('challenge_required')),
          record,
        }
      )
    ).resolves.toMatchObject({ allowed: false, hostAdmission: null });
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        reasonCode: 'meet_guest_unverified_refused',
        signalType: 'challenge_failed',
      })
    );
  });

  it('refuses an actively blocked network', async () => {
    const eventNetworkAllowed = vi.fn(async () => false);
    await expect(
      assessMeetGuestUnverifiedJoin(
        request(),
        { ...hostOnly, hostAdmissionFallback: true },
        {
          eventNetworkAllowed,
          resolve: vi.fn().mockResolvedValue(decision('standard')),
          record: vi.fn().mockResolvedValue(undefined),
        }
      )
    ).resolves.toMatchObject({ allowed: false, hostAdmission: null });
    expect(eventNetworkAllowed).toHaveBeenCalledWith('203.0.113.4');
  });

  it('refuses a reputation row in the blocked limit mode', async () => {
    await expect(
      assessMeetGuestUnverifiedJoin(
        request(),
        { ...hostOnly, hostAdmissionFallback: true },
        {
          eventNetworkAllowed: async () => true,
          resolve: vi.fn().mockResolvedValue({
            ...decision('restricted'),
            limitMode: 'blocked',
          }),
          record: vi.fn().mockResolvedValue(undefined),
        }
      )
    ).resolves.toMatchObject({ allowed: false, hostAdmission: null });
  });

  it('refuses a request without a trusted client IP before any lookup', async () => {
    const eventNetworkAllowed = vi.fn(async () => true);
    const resolve = vi.fn().mockResolvedValue(decision('standard'));
    const record = vi.fn().mockResolvedValue(undefined);
    for (const kind of ['unverified', 'human-check'] as const)
      await expect(
        assessMeetGuestUnverifiedJoin(
          request(),
          { meetingId, network: undefined, kind, hostAdmissionFallback: true },
          { eventNetworkAllowed, resolve, record }
        )
      ).resolves.toEqual({
        allowed: false,
        decision: null,
        hostAdmission: null,
        untrustedNetwork: true,
      });
    expect(resolve).not.toHaveBeenCalled();
    expect(eventNetworkAllowed).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('lets only the local rule skip the network lookup without a client IP', async () => {
    const eventNetworkAllowed = vi.fn(async () => false);
    await expect(
      assessMeetGuestUnverifiedJoin(
        request(),
        { meetingId, network: undefined },
        {
          eventNetworkAllowed,
          allowUntrustedLocalIp: () => true,
          resolve: vi.fn().mockResolvedValue(decision('standard')),
          record: vi.fn().mockResolvedValue(undefined),
        }
      )
    ).resolves.toMatchObject({ allowed: true });
    expect(eventNetworkAllowed).not.toHaveBeenCalled();
    // An event room still needs one, refused before any reputation lookup.
    const resolve = vi.fn().mockResolvedValue(decision('standard'));
    await expect(
      assessMeetGuestUnverifiedJoin(
        request(),
        { meetingId, network: undefined, event: true },
        { eventNetworkAllowed, allowUntrustedLocalIp: () => true, resolve }
      )
    ).resolves.toMatchObject({ untrustedNetwork: true, hostAdmission: null });
    expect(resolve).not.toHaveBeenCalled();
  });
});

const safari = () => {
  const browser = request();
  browser.headers.set(
    'user-agent',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
  );
  return browser;
};

it('keeps an event guest a lobby-only budget when the reputation store is down', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await expect(
    assessMeetGuestUnverifiedJoin(
      safari(),
      { meetingId, network: '203.0.113.4', event: true },
      {
        eventNetworkAllowed: async () => true,
        resolve: vi.fn().mockRejectedValue(new Error('down')),
        record: vi.fn(),
      }
    )
  ).resolves.toEqual({
    allowed: false,
    decision: null,
    hostAdmission: { networkLimit: 3 },
  });
  warn.mockRestore();
});

it('gives a blocked event network no lobby-only budget', async () => {
  await expect(
    assessMeetGuestUnverifiedJoin(
      safari(),
      {
        meetingId,
        network: '203.0.113.4',
        event: true,
        hostAdmissionFallback: true,
      },
      {
        eventNetworkAllowed: async () => false,
        resolve: vi.fn().mockResolvedValue(decision('standard')),
        record: vi.fn().mockResolvedValue(undefined),
      }
    )
  ).resolves.toMatchObject({ allowed: false, hostAdmission: null });
});

it.each([
  ['challenge_required', true],
  ['restricted', false],
] as const)('scores event guests in tier %s', async (tier, allowed) => {
  const browser = request();
  browser.headers.set(
    'user-agent',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
  );
  await expect(
    assessMeetGuestUnverifiedJoin(
      browser,
      { meetingId, network: '203.0.113.4', event: true },
      {
        eventNetworkAllowed: async () => true,
        resolve: vi.fn().mockResolvedValue(decision(tier)),
        record: vi.fn().mockResolvedValue(undefined),
      }
    )
  ).resolves.toMatchObject({ allowed });
});
