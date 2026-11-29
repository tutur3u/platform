import { z } from 'zod';

/**
 * Portable, framework-free domain contract for staff-only guest verification
 * overrides across Tuturuuu products (Meet first, extensible to any product
 * with anonymous guest flows).
 *
 * Default posture is always fail-closed: guest verification is REQUIRED unless
 * a staff-created, unrevoked, unexpired override matches room > workspace >
 * product scope.
 */

export const GUEST_VERIFICATION_PRODUCTS = ['meet'] as const;
export type GuestVerificationProduct =
  (typeof GUEST_VERIFICATION_PRODUCTS)[number];

export const GUEST_VERIFICATION_SCOPES = [
  'product',
  'workspace',
  'room',
] as const;
export type GuestVerificationScope = (typeof GUEST_VERIFICATION_SCOPES)[number];

export const GUEST_VERIFICATION_CLIENTS = ['admin-ui', 'cli', 'api'] as const;
export type GuestVerificationClient =
  (typeof GUEST_VERIFICATION_CLIENTS)[number];

/** Default override duration: 2 hours. */
export const GUEST_VERIFICATION_DEFAULT_TTL_SECONDS = 2 * 60 * 60;
/** Minimum override duration: 5 minutes. */
export const GUEST_VERIFICATION_MIN_TTL_SECONDS = 5 * 60;
/** Hard maximum override duration: 24 hours. */
export const GUEST_VERIFICATION_MAX_TTL_SECONDS = 24 * 60 * 60;

export const guestVerificationProductSchema = z.enum(
  GUEST_VERIFICATION_PRODUCTS
);
export const guestVerificationScopeSchema = z.enum(GUEST_VERIFICATION_SCOPES);

const reasonSchema = z
  .string()
  .trim()
  .min(3, 'Reason must be at least 3 characters')
  .max(500, 'Reason must be at most 500 characters')
  .refine(
    (value) => !/[\p{Cc}\p{Cs}]/u.test(value),
    'Reason must not contain control characters'
  );

export const guestVerificationActiveOverrideSchema = z.object({
  id: z.uuid(),
  product: guestVerificationProductSchema,
  scope: guestVerificationScopeSchema,
  scopeId: z.uuid().nullable(),
  reason: z.string(),
  createdBy: z.uuid(),
  createdByEmail: z.string().optional(),
  createdAt: z.string(),
  expiresAt: z.string(),
});

export type GuestVerificationActiveOverride = z.infer<
  typeof guestVerificationActiveOverrideSchema
>;

export const guestVerificationOverrideRecordSchema =
  guestVerificationActiveOverrideSchema.extend({
    revokedAt: z.string().nullable(),
    revokedBy: z.uuid().nullable(),
    revokeReason: z.string().nullable(),
    active: z.boolean(),
    status: z.enum(['active', 'revoked', 'expired']),
  });

export type GuestVerificationOverrideRecord = z.infer<
  typeof guestVerificationOverrideRecordSchema
>;

export const guestVerificationAuditEntrySchema = z.object({
  id: z.union([z.number().int(), z.string()]),
  occurredAt: z.string(),
  action: z.enum(['disable', 'enable']),
  product: guestVerificationProductSchema,
  scope: guestVerificationScopeSchema,
  scopeId: z.uuid().nullable(),
  overrideId: z.uuid().nullable(),
  actorUserId: z.uuid(),
  actorEmail: z.string(),
  reason: z.string(),
  expiresAt: z.string().nullable(),
  client: z.enum(GUEST_VERIFICATION_CLIENTS),
});

export type GuestVerificationAuditEntry = z.infer<
  typeof guestVerificationAuditEntrySchema
>;

export const guestVerificationPolicySchema = z.object({
  verificationRequired: z.boolean(),
  activeOverride: guestVerificationActiveOverrideSchema.nullable(),
});

export type GuestVerificationPolicy = z.infer<
  typeof guestVerificationPolicySchema
>;

export const guestVerificationStatusResponseSchema = z.object({
  evaluatedAt: z.string(),
  overrides: z.array(guestVerificationOverrideRecordSchema),
  audit: z.array(guestVerificationAuditEntrySchema),
});

export type GuestVerificationStatusResponse = z.infer<
  typeof guestVerificationStatusResponseSchema
>;

export const guestVerificationMutationSchema = z
  .discriminatedUnion('action', [
    z
      .object({
        action: z.literal('disable'),
        product: guestVerificationProductSchema,
        scope: guestVerificationScopeSchema.default('product'),
        scopeId: z.uuid().nullable().optional(),
        ttlSeconds: z
          .number()
          .int()
          .min(GUEST_VERIFICATION_MIN_TTL_SECONDS)
          .max(GUEST_VERIFICATION_MAX_TTL_SECONDS)
          .default(GUEST_VERIFICATION_DEFAULT_TTL_SECONDS),
        reason: reasonSchema,
        client: z.enum(GUEST_VERIFICATION_CLIENTS).optional(),
      })
      .strict(),
    z
      .object({
        action: z.literal('enable'),
        product: guestVerificationProductSchema,
        scope: guestVerificationScopeSchema.default('product'),
        scopeId: z.uuid().nullable().optional(),
        reason: reasonSchema,
        client: z.enum(GUEST_VERIFICATION_CLIENTS).optional(),
      })
      .strict(),
  ])
  .refine(
    (input) =>
      input.scope === 'product' ? !input.scopeId : Boolean(input.scopeId),
    {
      message:
        'Product-wide overrides take no scopeId; workspace and room overrides require a UUID scopeId.',
    }
  );

export type GuestVerificationMutationInput = z.output<
  typeof guestVerificationMutationSchema
>;

/** Default fail-closed policy when no active override exists or lookup fails. */
export const DEFAULT_GUEST_VERIFICATION_POLICY: GuestVerificationPolicy = {
  verificationRequired: true,
  activeOverride: null,
};

/** Parses durations like 30m, 2h, 24h into seconds within 5m..24h. */
export function parseGuestVerificationDuration(value: string): number {
  const match = value.trim().match(/^(\d{1,4})([mh])$/u);
  if (!match) {
    throw new Error(
      'Invalid duration. Use minutes or hours such as 30m, 2h, or 24h.'
    );
  }
  const amount = Number(match[1]);
  const unit = match[2] as 'm' | 'h';
  const seconds = amount * (unit === 'h' ? 3600 : 60);
  if (
    !Number.isSafeInteger(seconds) ||
    seconds < GUEST_VERIFICATION_MIN_TTL_SECONDS ||
    seconds > GUEST_VERIFICATION_MAX_TTL_SECONDS
  ) {
    throw new Error('Override duration must be between 5m and 24h.');
  }
  return seconds;
}

/** True only while an override is unrevoked and strictly unexpired. */
export function isGuestVerificationOverrideActive(
  override: { expiresAt: string; revokedAt?: string | null } | null | undefined,
  now = Date.now()
): boolean {
  if (!override || override.revokedAt) return false;
  const expiresMs = Date.parse(override.expiresAt);
  return Number.isFinite(expiresMs) && expiresMs > now;
}

/**
 * Pure policy evaluation over override rows (used by tests and read models).
 * Precedence: room > workspace > product. Auto-reverts to required at expiry.
 */
export function evaluateGuestVerificationPolicy(
  overrides: ReadonlyArray<
    GuestVerificationActiveOverride & { revokedAt?: string | null }
  >,
  target: {
    product: GuestVerificationProduct;
    workspaceId?: string | null;
    roomId?: string | null;
  },
  now = Date.now()
): GuestVerificationPolicy {
  const matching = overrides.filter((row) => {
    if (row.product !== target.product) return false;
    if (!isGuestVerificationOverrideActive(row, now)) return false;
    if (row.scope === 'room') {
      return Boolean(target.roomId) && row.scopeId === target.roomId;
    }
    if (row.scope === 'workspace') {
      return Boolean(target.workspaceId) && row.scopeId === target.workspaceId;
    }
    return row.scope === 'product' && row.scopeId === null;
  });

  if (matching.length === 0) return DEFAULT_GUEST_VERIFICATION_POLICY;

  const rank = (scope: GuestVerificationScope) =>
    scope === 'room' ? 0 : scope === 'workspace' ? 1 : 2;

  matching.sort((a, b) => {
    const diff = rank(a.scope) - rank(b.scope);
    if (diff !== 0) return diff;
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });

  const winner = matching[0]!;
  return {
    verificationRequired: false,
    activeOverride: {
      id: winner.id,
      product: winner.product,
      scope: winner.scope,
      scopeId: winner.scopeId,
      reason: winner.reason,
      createdBy: winner.createdBy,
      ...(winner.createdByEmail
        ? { createdByEmail: winner.createdByEmail }
        : {}),
      createdAt: winner.createdAt,
      expiresAt: winner.expiresAt,
    },
  };
}
