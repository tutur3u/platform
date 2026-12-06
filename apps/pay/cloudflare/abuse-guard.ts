import type { AbuseGuardBinding } from '@tuturuuu/utils/abuse-guard/client';
import { configureAbuseGuardRuntime } from '@tuturuuu/utils/abuse-guard/select';

/**
 * Emitted binding types describe the guard service by its fetch surface;
 * configurePayAbuseGuard calls it through its RPC API.
 */
export type EmittedAbuseGuardService = {
  fetch(...args: never[]): Promise<unknown>;
  run?: never;
};

export type PayAbuseGuardEnv = {
  ABUSE_GUARD?: AbuseGuardBinding | EmittedAbuseGuardService;
  ABUSE_GUARD_KEY_PEPPER?: string;
  ABUSE_GUARD_FAMILIES?: string;
  ABUSE_GUARD_TIMEOUT_MS?: string;
};

/**
 * Hands the shared abuse-guard binding to the runtime selector on every
 * request. Families stay on their current store until `ABUSE_GUARD_FAMILIES`
 * names them, so binding the service alone never changes a rate limit.
 */
export function configurePayAbuseGuard(env: PayAbuseGuardEnv) {
  configureAbuseGuardRuntime(
    env.ABUSE_GUARD
      ? {
          binding: env.ABUSE_GUARD as AbuseGuardBinding,
          pepper: env.ABUSE_GUARD_KEY_PEPPER,
          families: env.ABUSE_GUARD_FAMILIES,
          timeoutMs: env.ABUSE_GUARD_TIMEOUT_MS,
        }
      : null
  );
}
