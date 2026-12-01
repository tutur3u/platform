import type { AssetsBinding } from '@tuturuuu/start-bridge/assets';

export interface MailRuntimeEnv {
  ASSETS: AssetsBinding;
  /** Optional secret; without it the assigned proxy family reports `off` and fails open. */
  ABUSE_GUARD_KEY_PEPPER?: string;
  ABUSE_GUARD_FAMILIES?: string;
  ABUSE_GUARD_TIMEOUT_MS?: string;
  TUTURUUU_SERVICE_NAME?: string;
  /** Staging only: Access team domain and application AUD for JWT checks. */
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  /** Staging only: service token for server-side calls to the issuer. */
  CF_ACCESS_CLIENT_ID?: string;
  CF_ACCESS_CLIENT_SECRET?: string;
}
export interface MailExecutionContext {
  waitUntil(work: Promise<unknown>): void;
}
