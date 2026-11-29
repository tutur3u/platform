/** Lookup failure codes the citation capture reports; mirrors Web's Cite draft. */
export type LookupErrorCode =
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'UPSTREAM_ERROR'
  | 'TIMEOUT'
  | 'RESPONSE_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'LOOKUP_UNAVAILABLE';

const LOOKUP_ERROR_CODES = new Set<string>([
  'INVALID_INPUT',
  'NOT_FOUND',
  'UPSTREAM_ERROR',
  'TIMEOUT',
  'RESPONSE_TOO_LARGE',
  'RATE_LIMITED',
  'LOOKUP_UNAVAILABLE',
]);

const CODE_BY_STATUS: Record<number, LookupErrorCode> = {
  400: 'INVALID_INPUT',
  404: 'NOT_FOUND',
  413: 'RESPONSE_TOO_LARGE',
  415: 'INVALID_INPUT',
  429: 'RATE_LIMITED',
  503: 'LOOKUP_UNAVAILABLE',
  504: 'TIMEOUT',
};

/** Maps a failed lookup to a known code; server text is never shown. */
export function toLookupErrorCode(error: unknown): LookupErrorCode {
  if (error && typeof error === 'object') {
    const { code, message, status } = error as {
      code?: unknown;
      message?: unknown;
      status?: unknown;
    };
    for (const value of [code, message])
      if (typeof value === 'string' && LOOKUP_ERROR_CODES.has(value))
        return value as LookupErrorCode;
    if (typeof status === 'number' && CODE_BY_STATUS[status])
      return CODE_BY_STATUS[status];
  }
  return 'UPSTREAM_ERROR';
}
