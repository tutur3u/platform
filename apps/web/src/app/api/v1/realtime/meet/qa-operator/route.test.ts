import { createCliAppSession } from '@tuturuuu/auth/cli-session';
import { createAppCoordinationToken } from '@tuturuuu/utils/app-coordination-token';
import {
  createMeetQaServiceAuthorization,
  MEET_QA_OPERATOR_VERIFY_PATH,
} from '@tuturuuu/utils/meet-qa-operator-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from './route';

const dependencies = vi.hoisted(() => ({
  hitWindows: vi.fn(),
  list: vi.fn(),
  resolveIdentity: vi.fn(),
  assurance: vi.fn(),
  configure: vi.fn(),
  select: vi.fn(),
  verify: vi.fn(),
}));

vi.mock('@tuturuuu/auth/cli-session', async (load) => {
  const actual = await load<typeof import('@tuturuuu/auth/cli-session')>();
  return {
    ...actual,
    verifyCliAccessToken: (token: string) => {
      dependencies.verify();
      return actual.verifyCliAccessToken(token);
    },
  };
});

vi.mock('@tuturuuu/meet-core/features/call/server/qa-guest-operator', () => ({
  resolveMeetQaOperatorIdentity: dependencies.resolveIdentity,
}));
vi.mock('@tuturuuu/utils/abuse-guard/select', () => ({
  selectAbuseGuard: dependencies.select,
}));
vi.mock('@tuturuuu/utils/required-mfa-app-session', () => ({
  resolveRequiredMfaAppSessionAuthority: dependencies.assurance,
}));
vi.mock('@/lib/web-identity-abuse-guard', () => ({
  configureWebIdentityAbuseGuard: dependencies.configure,
}));
vi.mock('@/lib/cli-sessions/store', () => ({
  supabaseCliSessionStore: { list: dependencies.list },
}));

const serviceSecret = 'service-fixture-'.repeat(4);
const signingSecret = 'signing-fixture-'.repeat(4);
const userId = '11111111-1111-4111-8111-111111111111';
const sessionId = '22222222-2222-4222-8222-222222222222';
const email = 'operator@tuturuuu.com';

function issue(now: Date, cliSessionId: string | undefined = sessionId) {
  return createCliAppSession(
    { userId, cliSessionId },
    { now, secret: signingSecret }
  ).access.token;
}

function request(token: string, authorization?: string) {
  return new Request(`https://tuturuuu.com${MEET_QA_OPERATOR_VERIFY_PATH}`, {
    method: 'POST',
    headers: authorization ? { authorization } : undefined,
    body: token,
  });
}

function admittedRequest(token: string) {
  return request(
    token,
    createMeetQaServiceAuthorization(token, serviceSecret, Date.now())
  );
}

describe('Meet QA operator Web verifier', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('MEET_REALTIME_TOKEN_SECRET', serviceSecret);
    vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', signingSecret);
    dependencies.select.mockReturnValue({
      kind: 'durable-object',
      client: { hitWindows: dependencies.hitWindows },
    });
    dependencies.hitWindows.mockResolvedValue({ ok: true });
    dependencies.list.mockResolvedValue({ status: 'ok' });
    dependencies.resolveIdentity.mockResolvedValue({
      ok: true,
      operator: { id: userId, email },
    });
    dependencies.assurance.mockResolvedValue({ status: 'allowed' });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('returns only the checked operator and scopes for an active, permitted CLI session', async () => {
    const response = await POST(admittedRequest(issue(new Date())));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      userId,
      email,
      isStaff: true,
      qaOperator: true,
      scopes: ['internal-app:session', 'cli:access'],
    });
    expect(dependencies.list).toHaveBeenCalledWith({
      actorSessionId: sessionId,
      userId,
    });
    expect(dependencies.hitWindows.mock.invocationCallOrder[0]).toBeLessThan(
      dependencies.verify.mock.invocationCallOrder[0]!
    );
  });

  it('refuses missing, bad and expired service credentials before rate or token checks', async () => {
    const token = issue(new Date());
    const now = Date.now();
    for (const authorization of [
      undefined,
      createMeetQaServiceAuthorization(token, 'wrong-service-fixture', now),
      createMeetQaServiceAuthorization(token, serviceSecret, now - 31_000),
    ]) {
      const response = await POST(request(token, authorization));
      expect(response.status).toBe(401);
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
    expect(dependencies.configure).not.toHaveBeenCalled();
    expect(dependencies.verify).not.toHaveBeenCalled();
  });

  it('refuses a ticket presented with a different token body', async () => {
    const token = issue(new Date());
    const ticket = createMeetQaServiceAuthorization(
      token,
      serviceSecret,
      Date.now()
    );
    expect((await POST(request(`${token}x`, ticket))).status).toBe(401);
    expect(dependencies.verify).not.toHaveBeenCalled();
  });

  it('refuses malformed, expired, non-CLI and unregistered tokens', async () => {
    const old = new Date(Date.now() - 10 * 60 * 60 * 1000);
    const other = createAppCoordinationToken(
      { userId, targetApp: 'meet', originApp: 'web', scopes: [] },
      { secret: signingSecret }
    ).token;
    const wrongOrigin = createAppCoordinationToken(
      {
        userId,
        cliSessionId: sessionId,
        targetApp: 'platform',
        originApp: 'web',
        scopes: ['internal-app:session', 'cli:access'],
      },
      { secret: signingSecret }
    ).token;
    const unregistered = createCliAppSession(
      { userId },
      { secret: signingSecret }
    ).access.token;
    for (const token of [
      'malformed-fixture',
      issue(old),
      other,
      wrongOrigin,
      unregistered,
    ]) {
      expect((await POST(admittedRequest(token))).status).toBe(401);
    }
    expect(dependencies.list).not.toHaveBeenCalled();
  });

  it('refuses revoked sessions and live authorization failures without disclosing which check failed', async () => {
    const token = issue(new Date());
    dependencies.list.mockResolvedValueOnce({ status: 'actor_inactive' });
    expect((await POST(admittedRequest(token))).status).toBe(401);
    expect(dependencies.resolveIdentity).not.toHaveBeenCalled();

    dependencies.resolveIdentity.mockResolvedValueOnce({
      ok: false,
      response: new Response(null, { status: 403 }),
    });
    const nonStaff = await POST(admittedRequest(token));
    expect(nonStaff.status).toBe(401);
    expect(await nonStaff.text()).toBe('');

    dependencies.assurance.mockResolvedValueOnce({ status: 'denied' });
    expect((await POST(admittedRequest(token))).status).toBe(401);
  });

  it('refuses wrong methods, rate limits, and unavailable dependencies without verifying the token', async () => {
    const deniedMethod = GET();
    expect(deniedMethod.status).toBe(405);
    expect(deniedMethod.headers.get('cache-control')).toBe('no-store');
    const token = issue(new Date());
    dependencies.hitWindows.mockResolvedValueOnce({ ok: false });
    expect((await POST(admittedRequest(token))).status).toBe(429);
    dependencies.select.mockReturnValueOnce({ kind: 'off' });
    expect((await POST(admittedRequest(token))).status).toBe(503);
    expect(dependencies.verify).not.toHaveBeenCalled();
  });

  it('keeps the CLI token and thrown dependency errors out of Web logs', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(
      (method) => vi.spyOn(console, method).mockImplementation(() => undefined)
    );
    const token = issue(new Date());
    expect((await POST(admittedRequest(token))).status).toBe(200);
    dependencies.list.mockRejectedValueOnce(new Error(token));
    expect((await POST(admittedRequest(token))).status).toBe(503);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
