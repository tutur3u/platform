/**
 * The only origin that may receive a Git visitor's session cookie or token.
 * It is fixed in the reviewed source: a Worker setting with another value,
 * such as a stored `INTERNAL_WEB_API_ORIGIN`, has no effect.
 */
export const CENTRAL_WEB_ORIGIN = 'https://tuturuuu.com';
