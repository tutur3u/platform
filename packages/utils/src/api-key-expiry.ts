/**
 * PostgREST `or` filter that keeps only unexpired workspace API keys.
 *
 * Postgres resolves the `now()` literal to the transaction timestamp, so the
 * comparison runs on the database clock. A null `expires_at` never expires;
 * a key whose `expires_at` equals or precedes the database clock is excluded.
 * Every workspace API key lookup that authenticates a request applies this
 * filter so the expiry rule stays identical across request paths.
 */
export const ACTIVE_WORKSPACE_API_KEY_FILTER =
  'expires_at.is.null,expires_at.gt.now()';
