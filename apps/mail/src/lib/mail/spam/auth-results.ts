import {
  type SpamAuthSummary,
  type SpamAuthVerdict,
  trimTrailingDots,
} from './types';

/**
 * Authentication-Results parsing for inbound sender checks.
 *
 * Only the topmost Authentication-Results or ARC-Authentication-Results header
 * is read, and only when its authserv-id names the receiving MTA. The MTA
 * prepends its own header above every header the sender wrote, so any lower
 * copy is sender-controlled and could claim a pass it never earned.
 *
 * The MTA repeats sender-chosen text, such as the MAIL FROM address, inside its
 * own header. Quoted strings and comments are therefore parsed, never split,
 * and a header that stays ambiguous or repeats a single-valued method counts as
 * unauthenticated.
 */
export const TRUSTED_AUTHSERV_IDS = ['mx.cloudflare.net'] as const;

const AUTH_HEADER_KEYS = new Set([
  'authentication-results',
  'arc-authentication-results',
]);
const MAX_HEADER_LENGTH = 8192;
/** Methods the MTA reports once per message; a repeat means injected text. */
const SINGLE_RESULT_METHODS = ['dmarc', 'spf'] as const;

type HeaderLine = { key: string; value: string };

type MethodResult = {
  method: string;
  props: Record<string, string>;
  result: string;
};

export const NO_AUTH: SpamAuthSummary = {
  dkim: 'none',
  dmarc: 'none',
  fromAligned: false,
  spf: 'none',
};

/**
 * Splits a header value into `;` segments of whitespace-separated tokens,
 * dropping comments and keeping quoted strings whole. Returns null when a
 * quote or comment is unbalanced, or when a comment holds a quote: the text
 * inside could then end the comment early.
 */
function tokenizeSegments(value: string): string[][] | null {
  const segments: string[][] = [[]];
  let token = '';
  let depth = 0;
  let quoted = false;
  const flush = () => {
    if (token) segments.at(-1)?.push(token);
    token = '';
  };
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index] as string;
    if (quoted) {
      if (char === '\\') {
        token += char + (value[index + 1] ?? '');
        index += 1;
      } else {
        token += char;
        if (char === '"') quoted = false;
      }
    } else if (depth > 0) {
      if (char === '"') return null;
      if (char === '\\') index += 1;
      else if (char === '(') depth += 1;
      else if (char === ')') depth -= 1;
    } else if (char === '"') {
      token += char;
      quoted = true;
    } else if (char === '(') {
      flush();
      depth = 1;
    } else if (char === ')') {
      return null;
    } else if (char === ';') {
      flush();
      segments.push([]);
    } else if (/\s/u.test(char)) {
      flush();
    } else {
      token += char;
    }
  }
  if (quoted || depth > 0) return null;
  flush();
  return segments.filter((segment) => segment.length > 0);
}

function parseMethodResult([head, ...tokens]: string[]): MethodResult | null {
  const match = head?.match(/^([a-z0-9_-]+)=([a-z]+)$/iu);
  if (!match?.[1] || !match[2]) return null;
  const props: Record<string, string> = {};
  for (const token of tokens) {
    const separator = token.indexOf('=');
    if (separator <= 0) continue;
    const key = token.slice(0, separator).toLowerCase();
    // The first value wins: a repeat can only come from repeated sender text.
    props[key] ??= token
      .slice(separator + 1)
      .replace(/^"|"$/gu, '')
      .toLowerCase();
  }
  return {
    method: match[1].toLowerCase(),
    props,
    result: match[2].toLowerCase(),
  };
}

/**
 * Parses one header value; null when the authserv-id is not trusted or the
 * header is ambiguous.
 */
export function parseAuthenticationResults(
  value: string,
  trustedIds: readonly string[] = TRUSTED_AUTHSERV_IDS
) {
  if (value.length > MAX_HEADER_LENGTH) return null;
  const segments = tokenizeSegments(value);
  if (!segments) return null;
  // ARC-Authentication-Results starts with the instance tag `i=N`.
  if (segments[0]?.length === 1 && /^i=\d+$/iu.test(segments[0][0] ?? '')) {
    segments.shift();
  }
  const authservId = segments.shift()?.[0]?.toLowerCase();
  if (!authservId || !trustedIds.includes(authservId)) return null;
  const results = segments
    .map(parseMethodResult)
    .filter((entry): entry is MethodResult => entry !== null)
    // The MTA may also report SPF for the HELO name. That says nothing about
    // the sender's address, so it neither counts as a repeat nor as a pass.
    .filter(
      ({ method, props }) =>
        method !== 'spf' || !props['smtp.helo'] || !!props['smtp.mailfrom']
    );
  const repeated = SINGLE_RESULT_METHODS.some(
    (method) => results.filter((entry) => entry.method === method).length > 1
  );
  return repeated ? null : results;
}

/** Relaxed alignment without a public-suffix list: equal or parent/child. */
export function domainsAligned(left: string, right: string) {
  const a = trimTrailingDots(left.trim().toLowerCase());
  const b = trimTrailingDots(right.trim().toLowerCase());
  if (!a.includes('.') || !b.includes('.')) return false;
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

function verdictOf(results: MethodResult[], method: string): SpamAuthVerdict {
  const entries = results.filter((entry) => entry.method === method);
  if (entries.some((entry) => entry.result === 'pass')) return 'pass';
  if (
    entries.some((entry) =>
      ['fail', 'softfail', 'permerror', 'policy'].includes(entry.result)
    )
  ) {
    return 'fail';
  }
  return 'none';
}

function mailFromDomain(value: string | undefined) {
  if (!value) return '';
  const at = value.lastIndexOf('@');
  return at === -1 ? value : value.slice(at + 1);
}

export function summarizeAuthResults(
  results: MethodResult[] | null,
  fromDomain: string
): SpamAuthSummary {
  if (!results) return NO_AUTH;
  const passing = (method: string) =>
    results.filter(
      (entry) => entry.method === method && entry.result === 'pass'
    );
  const dmarc = verdictOf(results, 'dmarc');
  // DMARC already combines both alignments, so its failure is final.
  const fromAligned =
    Boolean(fromDomain) &&
    dmarc !== 'fail' &&
    (passing('dmarc').some(
      (entry) => (entry.props['header.from'] ?? '') === fromDomain.toLowerCase()
    ) ||
      passing('dkim').some((entry) =>
        domainsAligned(entry.props['header.d'] ?? '', fromDomain)
      ) ||
      passing('spf').some((entry) =>
        domainsAligned(mailFromDomain(entry.props['smtp.mailfrom']), fromDomain)
      ));
  return {
    dkim: verdictOf(results, 'dkim'),
    dmarc,
    fromAligned,
    spf: verdictOf(results, 'spf'),
  };
}

/**
 * Reads the topmost authentication header from headers in message order
 * (PostalMime's `headers` array). A lower, sender-written header is ignored.
 */
export function senderAuthFromHeaders(
  headers: readonly HeaderLine[],
  fromDomain: string,
  trustedIds: readonly string[] = TRUSTED_AUTHSERV_IDS
): SpamAuthSummary {
  const topmost = headers.find((header) =>
    AUTH_HEADER_KEYS.has(header.key.toLowerCase())
  );
  if (!topmost) return NO_AUTH;
  return summarizeAuthResults(
    parseAuthenticationResults(topmost.value, trustedIds),
    fromDomain
  );
}
