import type { Address, Email } from 'postal-mime';
import { senderAuthFromHeaders } from '../lib/mail/spam/auth-results';
import { addressDomain, type SpamAuthSummary } from '../lib/mail/spam/types';

function firstMailbox(address: Address | undefined) {
  return address?.group ? address.group[0] : address;
}

/**
 * Sender authentication of a parsed message as the receiving MTA recorded it.
 * Never throws: without a result the mail is delivered as unauthenticated.
 */
export function inboundSenderAuth(parsed: Email): SpamAuthSummary | undefined {
  try {
    return senderAuthFromHeaders(
      parsed.headers,
      addressDomain(firstMailbox(parsed.from)?.address)
    );
  } catch {
    console.warn('[mail] sender authentication could not be read');
    return undefined;
  }
}
