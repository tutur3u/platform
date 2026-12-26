import { resolveStoreUrl } from '../../logic/shared/storeUrl';

export type MobilePolicyPlatform = 'ios' | 'android';

export interface MobilePlatformVersionPolicy {
  effectiveVersion: string | null;
  minimumVersion: string | null;
  /** Sign-in by email code on this platform. */
  otpEnabled: boolean;
  storeUrl: string | null;
}

export interface MobileVersionPolicies {
  ios: MobilePlatformVersionPolicy;
  android: MobilePlatformVersionPolicy;
  /** Sign-in by email code on the website. */
  webOtpEnabled: boolean;
}

/** Fields a person has touched. Text stays as typed until it is saved. */
export interface MobileVersionPolicyEdits {
  readonly ios?: Partial<MobilePlatformVersionPolicy>;
  readonly android?: Partial<MobilePlatformVersionPolicy>;
  readonly webOtpEnabled?: boolean;
}

export type MobileVersionValidationErrorKind =
  | 'versionFormat'
  | 'storeUrlRequired'
  | 'storeUrlInvalid'
  | 'effectiveAtLeastMinimum';

export type MobileVersionValidationErrors = Readonly<
  Record<string, MobileVersionValidationErrorKind>
>;

const STRICT_SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function normalizeOptionalVersionString(
  raw: string | null | undefined
): string | null {
  const trimmed = raw?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizePlatformPolicy(
  policy: MobilePlatformVersionPolicy
): MobilePlatformVersionPolicy {
  return {
    effectiveVersion: normalizeOptionalVersionString(policy.effectiveVersion),
    minimumVersion: normalizeOptionalVersionString(policy.minimumVersion),
    otpEnabled: policy.otpEnabled,
    storeUrl: normalizeOptionalVersionString(policy.storeUrl),
  };
}

export function normalizeMobileVersionPolicies(
  policies: MobileVersionPolicies
): MobileVersionPolicies {
  return {
    ios: normalizePlatformPolicy(policies.ios),
    android: normalizePlatformPolicy(policies.android),
    webOtpEnabled: policies.webOtpEnabled,
  };
}

export function arePoliciesEqual(
  left: MobileVersionPolicies,
  right: MobileVersionPolicies
): boolean {
  const a = normalizeMobileVersionPolicies(left);
  const b = normalizeMobileVersionPolicies(right);
  return (
    a.ios.effectiveVersion === b.ios.effectiveVersion &&
    a.ios.minimumVersion === b.ios.minimumVersion &&
    a.ios.otpEnabled === b.ios.otpEnabled &&
    a.ios.storeUrl === b.ios.storeUrl &&
    a.android.effectiveVersion === b.android.effectiveVersion &&
    a.android.minimumVersion === b.android.minimumVersion &&
    a.android.otpEnabled === b.android.otpEnabled &&
    a.android.storeUrl === b.android.storeUrl &&
    a.webOtpEnabled === b.webOtpEnabled
  );
}

export function isStrictSemver(value: string): boolean {
  return STRICT_SEMVER.test(value);
}

export function compareStrictSemver(left: string, right: string): number {
  const a = left.split('.').map((part) => Number.parseInt(part, 10));
  const b = right.split('.').map((part) => Number.parseInt(part, 10));
  for (let i = 0; i < 3; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Validates both platforms against strict x.y.z SemVer, effective >= minimum,
 * a storeUrl whenever either version threshold is set, and store addresses only.
 */
export function validateMobileVersionPolicies(
  policies: MobileVersionPolicies
): MobileVersionValidationErrors {
  const normalized = normalizeMobileVersionPolicies(policies);
  const errors: Record<string, MobileVersionValidationErrorKind> = {};

  for (const platform of ['ios', 'android'] as const) {
    const entry = normalized[platform];
    const effValid =
      entry.effectiveVersion === null || isStrictSemver(entry.effectiveVersion);
    const minValid =
      entry.minimumVersion === null || isStrictSemver(entry.minimumVersion);

    if (!effValid) {
      errors[`${platform}.effectiveVersion`] = 'versionFormat';
    }
    if (!minValid) {
      errors[`${platform}.minimumVersion`] = 'versionFormat';
    }
    if (
      (entry.effectiveVersion !== null || entry.minimumVersion !== null) &&
      entry.storeUrl === null
    ) {
      errors[`${platform}.storeUrl`] = 'storeUrlRequired';
    }
    if (
      entry.storeUrl !== null &&
      resolveStoreUrl(platform, entry.storeUrl) === null
    ) {
      errors[`${platform}.storeUrl`] = 'storeUrlInvalid';
    }
    if (
      entry.effectiveVersion !== null &&
      entry.minimumVersion !== null &&
      effValid &&
      minValid &&
      compareStrictSemver(entry.effectiveVersion, entry.minimumVersion) < 0
    ) {
      errors[`${platform}.compare`] = 'effectiveAtLeastMinimum';
    }
  }

  return errors;
}

export function applyPolicyEdits(
  saved: MobileVersionPolicies,
  edits: MobileVersionPolicyEdits
): MobileVersionPolicies {
  return {
    ios: { ...saved.ios, ...edits.ios },
    android: { ...saved.android, ...edits.android },
    webOtpEnabled: edits.webOtpEnabled ?? saved.webOtpEnabled,
  };
}

function dropAppliedPlatformEdits(
  edits: Partial<MobilePlatformVersionPolicy> | undefined,
  saved: MobilePlatformVersionPolicy
): Partial<MobilePlatformVersionPolicy> {
  const typed = normalizePlatformPolicy({ ...saved, ...edits });
  const pending = { ...edits };
  if (typed.effectiveVersion === saved.effectiveVersion) {
    delete pending.effectiveVersion;
  }
  if (typed.minimumVersion === saved.minimumVersion) {
    delete pending.minimumVersion;
  }
  if (typed.storeUrl === saved.storeUrl) delete pending.storeUrl;
  if (typed.otpEnabled === saved.otpEnabled) delete pending.otpEnabled;
  return pending;
}

/** Edits the server already holds no longer cover what it sends later. */
export function dropAppliedEdits(
  edits: MobileVersionPolicyEdits,
  saved: MobileVersionPolicies
): MobileVersionPolicyEdits {
  return {
    ios: dropAppliedPlatformEdits(edits.ios, saved.ios),
    android: dropAppliedPlatformEdits(edits.android, saved.android),
    webOtpEnabled:
      edits.webOtpEnabled === saved.webOtpEnabled
        ? undefined
        : edits.webOtpEnabled,
  };
}
