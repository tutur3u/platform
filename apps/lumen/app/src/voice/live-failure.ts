/**
 * Where a talk failed and Google's own code for it, for the log and the page. Its words can quote the request, so they are
 * left out, and a code counts only when it is a number or plain letters, which no key is.
 */
export function failedAt(step: 'session' | 'connection' | 'talk', ...codes: unknown[]) {
  return [...new Set([step, ...codes.map(String).filter((code) => /^(?:\d{1,5}|[a-z_]{1,40})$/i.test(code) && !/^(?:undefined|null)$/.test(code))])].join(' ');
}

/**
 * Turns what Google gave as the reason into a code. The text itself is dropped, because an error can quote
 * the request it is about.
 */
export function liveFailure(reason: string) {
  if (/api key (?:not valid|expired|invalid)|invalid api key|permission|unauthenticated|\b40[13]\b/i.test(reason)) return 'provider_auth';
  if (/quota|exhausted|rate limit|\b429\b/i.test(reason)) return 'provider_rate_limited';
  if (/not found|not supported for|\b404\b/i.test(reason)) return 'provider_model_not_found';
  return 'provider_error';
}
