const SAFE_IDENTIFIER_PATTERN = /^[A-Za-z0-9_-]+$/;
const CONTROL_CHAR_PATTERN = /\p{Cc}/u;
const URL_SCHEME_PATTERN = /^[a-z][a-z\d+.-]*:/i;
export const MAX_SUPPORT_INQUIRY_BARE_SEGMENT_LENGTH = 255;

export type SupportInquiryMediaRejectionReason =
  | 'unauthenticated'
  | 'invalid_inquiry_id'
  | 'missing_creator'
  | 'forbidden_requester'
  | 'empty_path'
  | 'unsafe_path_syntax'
  | 'inquiry_id_collides_with_user'
  | 'foreign_or_missing_prefix'
  | 'not_listed_on_inquiry';

export type SupportInquiryMediaDecision =
  | {
      ok: true;
      storagePath: string;
      prefixKind: 'creator' | 'legacy_inquiry' | 'legacy_bare_name';
    }
  | {
      ok: false;
      reason: SupportInquiryMediaRejectionReason;
    };

export interface SupportInquiryMediaRequester {
  userId: string | null | undefined;
  /** True only for a verified staff session that may open the inquiries page. */
  isStaff?: boolean;
}

export interface SupportInquiryMediaTarget {
  inquiryId: string | null | undefined;
  creatorId: string | null | undefined;
  storedImages: readonly string[] | null;
  inquiryIdCollidesWithUser: boolean;
}

function isSafeIdentifier(value: string | null | undefined): value is string {
  return typeof value === 'string' && SAFE_IDENTIFIER_PATTERN.test(value);
}

/**
 * Validates that a raw support-inquiry storage path contains no control
 * characters, whitespace padding, traversal tokens, encoded characters,
 * backslashes, repeated/edge slashes, URL schemes, or query/fragment syntax.
 */
export function hasUnsafeSupportInquiryPathSyntax(raw: string): boolean {
  if (CONTROL_CHAR_PATTERN.test(raw)) return true;
  if (raw !== raw.trim()) return true;
  if (raw.startsWith('/') || raw.endsWith('/')) return true;
  if (
    raw.includes('..') ||
    raw.includes('\\') ||
    raw.includes('%') ||
    raw.includes('//') ||
    raw.includes('?') ||
    raw.includes('#')
  ) {
    return true;
  }
  if (URL_SCHEME_PATTERN.test(raw)) return true;
  return raw.split('/').includes('.');
}

/**
 * Authorizes a requester to sign attachments for a support inquiry.
 * The authenticated inquiry creator and staff who may open the inquiries page
 * are permitted; inquiries without a non-null creator_id are denied.
 */
export function authorizeSupportInquiryMediaRequester(input: {
  requester: SupportInquiryMediaRequester;
  inquiryId: string | null | undefined;
  creatorId: string | null | undefined;
}): { ok: true } | { ok: false; reason: SupportInquiryMediaRejectionReason } {
  if (!isSafeIdentifier(input.requester.userId)) {
    return { ok: false, reason: 'unauthenticated' };
  }
  if (!isSafeIdentifier(input.inquiryId)) {
    return { ok: false, reason: 'invalid_inquiry_id' };
  }
  if (!isSafeIdentifier(input.creatorId)) {
    return { ok: false, reason: 'missing_creator' };
  }
  if (
    input.requester.isStaff !== true &&
    input.requester.userId !== input.creatorId
  ) {
    return { ok: false, reason: 'forbidden_requester' };
  }
  return { ok: true };
}

/**
 * Validates and resolves a single support-inquiry storage path once:
 * - Entries containing `/` must pass strict syntax checks and start with
 *   `${creatorId}/` or (when the inquiry ID does not collide with an existing
 *   user ID) `${inquiryId}/`, and are signed as-is.
 * - Bare single-segment legacy names (no `/`) must pass strict syntax and
 *   length checks, require a non-colliding inquiry ID, and resolve exclusively
 *   to `${inquiryId}/${name}` using the inquiry row's own ID.
 */
export function validateSupportInquiryMediaPath(input: {
  inquiryId: string | null | undefined;
  creatorId: string | null | undefined;
  mediaPath: string;
  inquiryIdCollidesWithUser: boolean;
}): SupportInquiryMediaDecision {
  if (!isSafeIdentifier(input.inquiryId)) {
    return { ok: false, reason: 'invalid_inquiry_id' };
  }
  if (!isSafeIdentifier(input.creatorId)) {
    return { ok: false, reason: 'missing_creator' };
  }
  if (input.mediaPath.length === 0) {
    return { ok: false, reason: 'empty_path' };
  }
  if (hasUnsafeSupportInquiryPathSyntax(input.mediaPath)) {
    return { ok: false, reason: 'unsafe_path_syntax' };
  }

  if (!input.mediaPath.includes('/')) {
    if (input.mediaPath.length > MAX_SUPPORT_INQUIRY_BARE_SEGMENT_LENGTH) {
      return { ok: false, reason: 'unsafe_path_syntax' };
    }
    if (input.inquiryIdCollidesWithUser) {
      return { ok: false, reason: 'inquiry_id_collides_with_user' };
    }
    return {
      ok: true,
      storagePath: `${input.inquiryId}/${input.mediaPath}`,
      prefixKind: 'legacy_bare_name',
    };
  }

  const creatorPrefix = `${input.creatorId}/`;
  if (input.mediaPath.startsWith(creatorPrefix)) {
    return {
      ok: true,
      storagePath: input.mediaPath,
      prefixKind: 'creator',
    };
  }

  const legacyInquiryPrefix = `${input.inquiryId}/`;
  if (input.mediaPath.startsWith(legacyInquiryPrefix)) {
    if (input.inquiryIdCollidesWithUser) {
      return { ok: false, reason: 'inquiry_id_collides_with_user' };
    }
    return {
      ok: true,
      storagePath: input.mediaPath,
      prefixKind: 'legacy_inquiry',
    };
  }

  return { ok: false, reason: 'foreign_or_missing_prefix' };
}

/**
 * Collects the validated set of signable storage paths listed on an inquiry row.
 */
export function collectAllowedSupportInquiryMediaPaths(input: {
  inquiryId: string | null | undefined;
  creatorId: string | null | undefined;
  storedImages: readonly string[] | null;
  inquiryIdCollidesWithUser: boolean;
}): Set<string> {
  const allowed = new Set<string>();
  const images = input.storedImages ?? [];

  for (const storedPath of images) {
    const decision = validateSupportInquiryMediaPath({
      inquiryId: input.inquiryId,
      creatorId: input.creatorId,
      mediaPath: storedPath,
      inquiryIdCollidesWithUser: input.inquiryIdCollidesWithUser,
    });
    if (decision.ok) {
      allowed.add(decision.storagePath);
    }
  }

  return allowed;
}

/**
 * End-to-end decision predicate for signing a requested support-inquiry
 * attachment path. Always enforces membership against `inquiry.storedImages`
 * (treating `null` as an empty list).
 */
export function evaluateSupportInquiryMediaAccess(input: {
  requester: SupportInquiryMediaRequester;
  inquiry: SupportInquiryMediaTarget;
  requestedPath: string;
}): SupportInquiryMediaDecision {
  const auth = authorizeSupportInquiryMediaRequester({
    requester: input.requester,
    inquiryId: input.inquiry.inquiryId,
    creatorId: input.inquiry.creatorId,
  });
  if (!auth.ok) {
    return auth;
  }

  const validated = validateSupportInquiryMediaPath({
    inquiryId: input.inquiry.inquiryId,
    creatorId: input.inquiry.creatorId,
    mediaPath: input.requestedPath,
    inquiryIdCollidesWithUser: input.inquiry.inquiryIdCollidesWithUser,
  });
  if (!validated.ok) {
    return validated;
  }

  const allowed = collectAllowedSupportInquiryMediaPaths({
    inquiryId: input.inquiry.inquiryId,
    creatorId: input.inquiry.creatorId,
    storedImages: input.inquiry.storedImages,
    inquiryIdCollidesWithUser: input.inquiry.inquiryIdCollidesWithUser,
  });
  if (!allowed.has(validated.storagePath)) {
    return { ok: false, reason: 'not_listed_on_inquiry' };
  }

  return validated;
}
