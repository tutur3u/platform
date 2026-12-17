/**
 * Shared spam-filter vocabulary. Pure and dependency-free: the Email Routing
 * Worker bundles it next to PostalMime, and the Mail Worker validates the same
 * shapes at ingest.
 */

export type SpamAuthVerdict = 'pass' | 'fail' | 'none';

/**
 * Sender authentication as the receiving MTA recorded it. `fromAligned` is
 * true when DMARC passed for the From domain, or a passing DKIM signature or
 * SPF MAIL FROM is aligned with it.
 */
export type SpamAuthSummary = {
  dkim: SpamAuthVerdict;
  dmarc: SpamAuthVerdict;
  fromAligned: boolean;
  spf: SpamAuthVerdict;
};

/** Domains whose authenticated senders always go to Inbox. */
export const INTERNAL_MAIL_DOMAINS = ['tuturuuu.com'] as const;

export function isInternalMailDomain(
  domain: string | null | undefined,
  managedDomains: readonly string[] = []
) {
  const normalized = domain?.trim().toLowerCase();
  if (!normalized) return false;
  return (
    (INTERNAL_MAIL_DOMAINS as readonly string[]).includes(normalized) ||
    managedDomains.some((value) => value.trim().toLowerCase() === normalized)
  );
}

export function addressDomain(address: string | null | undefined) {
  const value = address?.trim().toLowerCase() ?? '';
  const at = value.lastIndexOf('@');
  return at === -1 ? '' : trimTrailingDots(value.slice(at + 1));
}

/** Linear; a `\.+$` pattern is quadratic on a long run of dots. */
export function trimTrailingDots(value: string) {
  let end = value.length;
  while (end > 0 && value[end - 1] === '.') end -= 1;
  return value.slice(0, end);
}
