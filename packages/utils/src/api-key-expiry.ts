/**
 * PostgREST `or` filter that keeps only unexpired workspace API keys.
 *
 * `now` is Postgres's special timestamptz input value: PostgREST binds it as a
 * parameter and Postgres resolves it to the transaction timestamp, so the
 * comparison runs on the database clock. It carries no parentheses because
 * PostgREST reads an unquoted `or` operand up to the first `,` or `)`, so a
 * `now()` operand would close the group early. A null `expires_at` never
 * expires; a key whose `expires_at` equals or precedes the database clock is
 * excluded. Every workspace API key lookup that authenticates a request
 * applies this filter so the expiry rule stays identical across request paths.
 */
export const ACTIVE_WORKSPACE_API_KEY_FILTER =
  'expires_at.is.null,expires_at.gt.now';
