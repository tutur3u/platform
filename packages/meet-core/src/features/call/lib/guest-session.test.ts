import { describe, expect, it } from 'vitest';
import {
  MEET_GUEST_TTL_SECONDS,
  MEET_QA_GUEST_MAX_TTL_SECONDS,
  meetGuestCookieHeader,
  normalizeMeetGuestName,
  signMeetGuestSession,
  verifyMeetGuestSession,
} from './guest-session';

const secret = 'test-secret';
const meetingId = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const guestId = '2d6c8a1e-4b5f-4c3d-9e8f-0a1b2c3d4e5f';
const now = 1_800_000_000;

async function cookie(
  overrides: Partial<Parameters<typeof signMeetGuestSession>[0]> = {}
) {
  return signMeetGuestSession(
    { guestId, meetingId, displayName: 'Hà My', exp: now + 600, ...overrides },
    secret
  );
}

describe('meet guest session', () => {
  it('round-trips a signed session for the same meeting', async () => {
    await expect(
      verifyMeetGuestSession(await cookie(), meetingId, secret, now)
    ).resolves.toEqual({
      guestId,
      meetingId,
      displayName: 'Hà My',
      exp: now + 600,
    });
  });

  it('refuses another meeting, another secret, tampering and expiry', async () => {
    const value = await cookie();
    const other = '0c9b1f6e-1111-4c3d-9e8f-0a1b2c3d4e5f';
    await expect(
      verifyMeetGuestSession(value, other, secret, now)
    ).resolves.toBeNull();
    await expect(
      verifyMeetGuestSession(value, meetingId, 'other', now)
    ).resolves.toBeNull();
    const [body, signature] = value.split('.');
    await expect(
      verifyMeetGuestSession(`${body}x.${signature}`, meetingId, secret, now)
    ).resolves.toBeNull();
    await expect(
      verifyMeetGuestSession(value, meetingId, secret, now + 601)
    ).resolves.toBeNull();
    await expect(
      verifyMeetGuestSession(undefined, meetingId, secret, now)
    ).resolves.toBeNull();
    await expect(
      verifyMeetGuestSession('a.b.c', meetingId, secret, now)
    ).resolves.toBeNull();
  });

  it('refuses an expiry beyond the guest lifetime and a non-uuid guest id', async () => {
    await expect(
      verifyMeetGuestSession(
        await cookie({ exp: now + MEET_GUEST_TTL_SECONDS + 60 }),
        meetingId,
        secret,
        now
      )
    ).resolves.toBeNull();
    await expect(
      verifyMeetGuestSession(
        await cookie({ guestId: 'not-a-uuid' }),
        meetingId,
        secret,
        now
      )
    ).resolves.toBeNull();
  });

  it('bounds a staff room cookie at seven days and preserves its meeting binding', async () => {
    const expiresAt = now + 604800;
    const value = await cookie({ staffMeeting: true, exp: expiresAt });
    await expect(
      verifyMeetGuestSession(value, meetingId, secret, now + 43201)
    ).resolves.toMatchObject({ staffMeeting: true, exp: expiresAt });
    await expect(
      verifyMeetGuestSession(value, meetingId, secret, expiresAt)
    ).resolves.toBeNull();
    await expect(
      verifyMeetGuestSession(
        await cookie({ staffMeeting: true, exp: expiresAt + 1 }),
        meetingId,
        secret,
        now
      )
    ).resolves.toBeNull();
  });

  it('normalizes display names and strips control characters', () => {
    expect(normalizeMeetGuestName('  An ‮ Nguyen\n ')).toBe('An Nguyen');
    expect(normalizeMeetGuestName('x'.repeat(200))).toHaveLength(60);
    expect(normalizeMeetGuestName(42)).toBe('');
    expect(normalizeMeetGuestName('   ')).toBe('');
  });

  it('builds an HttpOnly, Secure, host-only cookie', () => {
    const name = '__Host-meet-guest-a';
    const header = meetGuestCookieHeader(name, 'value', 60);
    expect(header).toContain('__Host-meet-guest-a=value');
    expect(header).toContain('HttpOnly');
    expect(header).toContain('Secure');
    expect(header).toContain('Path=/');
    expect(header).not.toContain('Domain');
    expect(meetGuestCookieHeader(name, '', 0)).toContain('Max-Age=0');
  });

  it('round-trips server-signed QA guest tags and enforces the 60-minute max TTL', async () => {
    const qa = {
      sessionId: '33333333-3333-4333-8333-333333333333',
      runId: 'abcd1234',
      tag: 'qa-meet-guest:abcd1234',
      excludeAnalytics: true as const,
      excludeBilling: true as const,
    };
    const valid = await signMeetGuestSession(
      {
        guestId: '22222222-2222-4222-8222-222222222222',
        meetingId,
        displayName: 'QA Guest',
        exp: now + MEET_QA_GUEST_MAX_TTL_SECONDS,
        turnstileVerified: true,
        qa,
      },
      secret
    );
    const verified = await verifyMeetGuestSession(
      valid,
      meetingId,
      secret,
      now
    );
    expect(verified?.qa).toEqual(qa);
    expect(verified?.turnstileVerified).toBe(true);

    // Exceeding 60 minutes must be refused for QA guest cookies.
    const tooLong = await signMeetGuestSession(
      {
        guestId: '22222222-2222-4222-8222-222222222222',
        meetingId,
        displayName: 'QA Guest',
        exp: now + MEET_QA_GUEST_MAX_TTL_SECONDS + 60,
        staffMeeting: true,
        turnstileVerified: true,
        qa,
      },
      secret
    );
    await expect(
      verifyMeetGuestSession(tooLong, meetingId, secret, now)
    ).resolves.toBeNull();
  });
});
