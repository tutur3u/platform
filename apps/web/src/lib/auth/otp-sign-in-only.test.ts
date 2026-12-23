import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  checkEmailInfrastructureBlocked: vi.fn(),
  checkIfUserExists: vi.fn(),
  checkOTPSendAllowed: vi.fn(),
  createClient: vi.fn(),
  logAbuseEvent: vi.fn(),
  prepareNormalAuthRecoveryOverrideUse: vi.fn(),
  recordOTPSendSuccess: vi.fn(),
  signInWithOtp: vi.fn(),
  signUp: vi.fn(),
  verifyTurnstileToken: vi.fn(),
  waitUntil: vi.fn(),
}));

vi.mock('@opennextjs/cloudflare/cloudflare-context', () => ({
  getCloudflareContext: () => ({ ctx: { waitUntil: mocks.waitUntil } }),
}));

vi.mock('@tuturuuu/cloudflare/turnstile/server', () => ({
  isTurnstileError: () => false,
  resolveTurnstileToken: () => ({
    captchaOptions: { captchaToken: 'captcha-token' },
    captchaToken: 'captcha-token',
    shouldBypassForDev: false,
  }),
  verifyTurnstileToken: mocks.verifyTurnstileToken,
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
  createClient: mocks.createClient,
  createDetachedClient: () => ({
    auth: { signInWithOtp: mocks.signInWithOtp, signUp: mocks.signUp },
  }),
}));

vi.mock('@tuturuuu/utils/abuse-protection', () => ({
  checkOTPSendAllowed: mocks.checkOTPSendAllowed,
  classifyPotentialSpamUserAgent: () => ({ riskLevel: 'allow' }),
  extractIPFromHeaders: () => '1.2.3.4',
  extractUserAgentFromHeaders: () => 'EASY/1.0',
  logAbuseEvent: mocks.logAbuseEvent,
  recordOTPSendSuccess: mocks.recordOTPSendSuccess,
}));

vi.mock('@tuturuuu/utils/email/server', () => ({
  checkEmailInfrastructureBlocked: mocks.checkEmailInfrastructureBlocked,
  checkIfUserExists: mocks.checkIfUserExists,
  generateRandomPassword: () => 'random-password',
  validateEmail: async (email: string) => email,
}));

vi.mock('@/lib/mobile-version-policy', () => ({
  getMobileVersionPolicies: async () => ({ ios: { otpEnabled: true } }),
}));

vi.mock('./local-e2e', () => ({
  shouldBypassSupabaseAuthCaptchaForDev: () => false,
}));

vi.mock('./recovery', () => ({
  prepareNormalAuthRecoveryOverrideUse:
    mocks.prepareNormalAuthRecoveryOverrideUse,
}));

const success = { body: { success: true }, status: 200 };

async function send() {
  const { OtpSendRequestSchema, sendOtp } = await import('./otp');
  const input = OtpSendRequestSchema.parse({
    captchaToken: 'captcha-token',
    client: 'mobile',
    email: 'person@example.com',
    platform: 'ios',
    signInOnly: true,
  });
  return sendOtp(input, {
    client: 'mobile',
    endpoint: '/api/v1/auth/otp/send',
    headers: new Headers(),
    platform: 'ios',
  });
}

const finishBackground = () =>
  Promise.all(mocks.waitUntil.mock.calls.map(([task]) => task));

describe('sign-in-only code requests', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.checkEmailInfrastructureBlocked.mockResolvedValue({
      isBlocked: false,
    });
    mocks.checkIfUserExists.mockResolvedValue('user-1');
    mocks.checkOTPSendAllowed.mockResolvedValue({ allowed: true });
    mocks.prepareNormalAuthRecoveryOverrideUse.mockResolvedValue(null);
    mocks.signInWithOtp.mockResolvedValue({ error: null });
  });

  const blocked = () =>
    mocks.checkEmailInfrastructureBlocked.mockResolvedValue({
      blockType: 'bounce',
      isBlocked: true,
    });

  it.each<[string, { arrange?: () => void; override?: object; sends: number }]>(
    [
      ['a known email', { sends: 1 }],
      [
        'an unknown email',
        {
          arrange: () => mocks.checkIfUserExists.mockResolvedValue(undefined),
          sends: 0,
        },
      ],
      ['a blocked email', { arrange: blocked, sends: 0 }],
      [
        'a blocked email with a recovery override',
        { arrange: blocked, override: { id: 'override-1' }, sends: 1 },
      ],
      [
        'a send the provider refuses',
        {
          arrange: () =>
            mocks.signInWithOtp.mockResolvedValue({ error: { status: 429 } }),
          sends: 1,
        },
      ],
      [
        'a failed account lookup',
        {
          arrange: () => mocks.checkIfUserExists.mockRejectedValue('failed'),
          sends: 0,
        },
      ],
    ]
  )(
    'answers %s the same, without waiting for its lookup',
    async (_name, { arrange, override = null, sends }) => {
      const logged = vi.spyOn(console, 'error').mockReturnValue(undefined);
      arrange?.();
      // The first step that depends on the email stays open past the answer.
      const lookup = Promise.withResolvers<object | null>();
      mocks.prepareNormalAuthRecoveryOverrideUse.mockReturnValue(
        lookup.promise
      );

      const pending = Symbol('still waiting');
      const answer = await Promise.race([
        send(),
        new Promise((resolve) => setTimeout(resolve, 2000, pending)),
      ]);
      expect(answer).toEqual(success);
      expect(mocks.checkIfUserExists).not.toHaveBeenCalled();
      expect(mocks.waitUntil).toHaveBeenCalledOnce();

      lookup.resolve(override);
      await finishBackground();
      expect(mocks.signInWithOtp).toHaveBeenCalledTimes(sends);
      expect(mocks.signUp).not.toHaveBeenCalled();
      // The request's client could set a cookie for known emails only.
      expect(mocks.createClient).not.toHaveBeenCalled();
      expect(JSON.stringify(logged.mock.calls)).not.toContain('person@');
      logged.mockRestore();
    }
  );

  it('sends the code without allowing sign-up', async () => {
    await send();
    await finishBackground();
    expect(mocks.signInWithOtp).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          captchaToken: 'captcha-token',
          shouldCreateUser: false,
        }),
      })
    );
    expect(mocks.recordOTPSendSuccess).toHaveBeenCalledOnce();
  });

  it('logs a refused send without the address', async () => {
    const logged = vi.spyOn(console, 'error').mockReturnValue(undefined);
    mocks.signInWithOtp.mockResolvedValue({
      error: {
        code: 'unexpected_failure',
        message: 'Error sending email to person@example.com',
        status: 500,
      },
    });
    await send();
    await finishBackground();
    expect(logged.mock.calls).toEqual([
      [
        'OTP email was not sent',
        { code: 'unexpected_failure', stage: 'sign_in_with_otp', status: 500 },
      ],
    ]);
    logged.mockRestore();
  });

  it('limits every email alike, even one with a recovery override', async () => {
    mocks.prepareNormalAuthRecoveryOverrideUse.mockResolvedValue({
      id: 'override-1',
    });
    mocks.checkOTPSendAllowed.mockResolvedValue({
      allowed: false,
      retryAfter: 60,
    });
    expect(await send()).toEqual({
      body: {
        error: 'Too many requests. Please try again later.',
        retryAfter: 60,
      },
      status: 429,
    });
    expect(mocks.checkOTPSendAllowed).toHaveBeenCalledWith(
      '1.2.3.4',
      'person@example.com',
      expect.anything()
    );
    expect(mocks.verifyTurnstileToken).toHaveBeenCalledOnce();
    expect(mocks.waitUntil).not.toHaveBeenCalled();
    expect(mocks.checkIfUserExists).not.toHaveBeenCalled();
  });
});
