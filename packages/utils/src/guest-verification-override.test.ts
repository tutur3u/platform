import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GUEST_VERIFICATION_POLICY,
  evaluateGuestVerificationPolicy,
  GUEST_VERIFICATION_DEFAULT_TTL_SECONDS,
  GUEST_VERIFICATION_MAX_TTL_SECONDS,
  guestVerificationMutationSchema,
  isGuestVerificationOverrideActive,
  parseGuestVerificationDuration,
} from './guest-verification-override';

const WS_ID = '11111111-1111-4111-8111-111111111111';
const ROOM_ID = '22222222-2222-4222-8222-222222222222';
const ACTOR_ID = '33333333-3333-4333-8333-333333333333';

describe('guest-verification-override domain policy', () => {
  it('parses valid durations within 5m..24h and rejects out-of-range values', () => {
    expect(parseGuestVerificationDuration('5m')).toBe(300);
    expect(parseGuestVerificationDuration('2h')).toBe(
      GUEST_VERIFICATION_DEFAULT_TTL_SECONDS
    );
    expect(parseGuestVerificationDuration('24h')).toBe(
      GUEST_VERIFICATION_MAX_TTL_SECONDS
    );
    expect(() => parseGuestVerificationDuration('4m')).toThrow();
    expect(() => parseGuestVerificationDuration('25h')).toThrow();
    expect(() => parseGuestVerificationDuration('2d')).toThrow();
    expect(() => parseGuestVerificationDuration('0h')).toThrow();
  });

  it('defaults to verification required and auto-reverts upon expiry or revocation', () => {
    const now = Date.parse('2026-11-29T10:00:00.000Z');
    expect(
      evaluateGuestVerificationPolicy(
        [],
        { product: 'meet', workspaceId: WS_ID, roomId: ROOM_ID },
        now
      )
    ).toEqual(DEFAULT_GUEST_VERIFICATION_POLICY);

    const activeOverride = {
      id: '44444444-4444-4444-8444-444444444444',
      product: 'meet' as const,
      scope: 'room' as const,
      scopeId: ROOM_ID,
      reason: 'Scheduled open class',
      createdBy: ACTOR_ID,
      createdAt: '2026-11-29T09:00:00.000Z',
      expiresAt: '2026-11-29T11:00:00.000Z',
      revokedAt: null,
    };

    const during = evaluateGuestVerificationPolicy(
      [activeOverride],
      { product: 'meet', workspaceId: WS_ID, roomId: ROOM_ID },
      now
    );
    expect(during.verificationRequired).toBe(false);
    expect(during.activeOverride?.id).toBe(activeOverride.id);

    // At and after expiresAt, auto-reverts to verification required.
    const atExpiry = evaluateGuestVerificationPolicy(
      [activeOverride],
      { product: 'meet', workspaceId: WS_ID, roomId: ROOM_ID },
      Date.parse('2026-11-29T11:00:00.000Z')
    );
    expect(atExpiry).toEqual(DEFAULT_GUEST_VERIFICATION_POLICY);
    expect(
      isGuestVerificationOverrideActive(
        activeOverride,
        Date.parse('2026-11-29T11:00:01.000Z')
      )
    ).toBe(false);

    // Revoked overrides immediately revert.
    const revoked = evaluateGuestVerificationPolicy(
      [{ ...activeOverride, revokedAt: '2026-11-29T09:30:00.000Z' }],
      { product: 'meet', workspaceId: WS_ID, roomId: ROOM_ID },
      now
    );
    expect(revoked).toEqual(DEFAULT_GUEST_VERIFICATION_POLICY);
  });

  it('prefers room over workspace over product scope', () => {
    const now = Date.parse('2026-11-29T10:00:00.000Z');
    const productRow = {
      id: '44444444-4444-4444-8444-444444444401',
      product: 'meet' as const,
      scope: 'product' as const,
      scopeId: null,
      reason: 'Product override',
      createdBy: ACTOR_ID,
      createdAt: '2026-11-29T09:00:00.000Z',
      expiresAt: '2026-11-29T12:00:00.000Z',
    };
    const wsRow = {
      ...productRow,
      id: '44444444-4444-4444-8444-444444444402',
      scope: 'workspace' as const,
      scopeId: WS_ID,
      reason: 'Workspace override',
    };
    const roomRow = {
      ...productRow,
      id: '44444444-4444-4444-8444-444444444403',
      scope: 'room' as const,
      scopeId: ROOM_ID,
      reason: 'Room override',
    };

    expect(
      evaluateGuestVerificationPolicy(
        [productRow, wsRow, roomRow],
        { product: 'meet', workspaceId: WS_ID, roomId: ROOM_ID },
        now
      ).activeOverride?.scope
    ).toBe('room');

    expect(
      evaluateGuestVerificationPolicy(
        [productRow, wsRow],
        { product: 'meet', workspaceId: WS_ID, roomId: ROOM_ID },
        now
      ).activeOverride?.scope
    ).toBe('workspace');

    expect(
      evaluateGuestVerificationPolicy(
        [productRow],
        { product: 'meet', workspaceId: WS_ID, roomId: ROOM_ID },
        now
      ).activeOverride?.scope
    ).toBe('product');
  });

  it('validates scope/scopeId pairs and mandatory reason on mutations', () => {
    expect(
      guestVerificationMutationSchema.safeParse({
        action: 'disable',
        product: 'meet',
        scope: 'product',
        reason: 'Incident mitigation',
      }).success
    ).toBe(true);

    expect(
      guestVerificationMutationSchema.safeParse({
        action: 'disable',
        product: 'meet',
        scope: 'product',
        scopeId: WS_ID,
        reason: 'Invalid product scopeId',
      }).success
    ).toBe(false);

    expect(
      guestVerificationMutationSchema.safeParse({
        action: 'disable',
        product: 'meet',
        scope: 'room',
        reason: 'Missing room scopeId',
      }).success
    ).toBe(false);

    expect(
      guestVerificationMutationSchema.safeParse({
        action: 'disable',
        product: 'meet',
        scope: 'room',
        scopeId: ROOM_ID,
        ttlSeconds: 25 * 3600,
        reason: 'Too long',
      }).success
    ).toBe(false);
  });
});
