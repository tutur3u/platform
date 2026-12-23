import { normalizeAddress } from './parser';
import type { AnyRecord, ParsedEmail } from './types';

/** What tells a sign-in email from others. */
export type SenderDetails = Pick<
  ParsedEmail,
  'from' | 'headers' | 'internetMessageId'
>;

/**
 * Senders of emails with a code or link that signs somebody in or confirms an
 * address: our own, those of the providers people can sign in with, and that of
 * the login page in front of our staff hosts. They count whether or not a
 * mailbox has their address.
 */
const SIGN_IN_SENDERS = new Set([
  'noreply@tuturuuu.com',
  'notifications@tuturuuu.com',
  'noreply@mail.app.supabase.io',
  'account-verification-noreply@google.com',
  'no-reply@google.com',
  'noreply@google.com',
  'noreply@github.com',
  'noreply@notify.cloudflare.com',
]);
const SIGN_IN_SENDER_DOMAINS = new Set([
  'accounts.google.com',
  'accountprotection.microsoft.com',
  'email.apple.com',
  'id.apple.com',
]);

/**
 * Kinds of our own emails (`email_audit.template_type`) that neither let
 * somebody in nor confirm an address. A new kind counts as a sign-in email
 * until it is listed here.
 */
const OTHER_KINDS = new Set([
  'calendar-event-invitation',
  'deadline-reminder',
  'form-response-copy',
  'form-submission-notification',
  'infrastructure-docker-recovery-alert',
  'internal-email',
  'lead-follow-up',
  'live-budget-alert',
  'mail',
  'notification-digest',
  'periodic-user-report',
  'policy-notice',
  'topic-announcement',
  'user-group-post',
]);

const OWN_DOMAIN = /^(?:[a-z0-9-]+\.)*(?:tuturuuu|tutur3u)\.com$/u;
/** Amazon SES sets the Message-ID itself: `<id@region.amazonses.com>`. */
const SES_MESSAGE_ID = /^<?([^<>@\s]+)@(?:[a-z0-9-]+\.)*amazonses\.com>?$/iu;

/** A failed lookup stops the delivery, so the sending server tries again. */
async function findRow(query: AnyRecord) {
  const { data, error } = await query.limit(1);
  if (error) throw error;
  return data[0] ?? null;
}

/**
 * Whether an email signs somebody in or confirms an address. Such an email is
 * meant for the person at that address only.
 *
 * Emails our apps send are recognized by their entry in the send log, whatever
 * their sender. An email that names one of our senders and has no entry counts
 * as a sign-in email. A colleague's own mail program doesn't send through SES;
 * their mailbox tells them apart.
 */
export async function isSignInEmail(admin: AnyRecord, email: SenderDetails) {
  const sesId = email.internetMessageId?.trim().match(SES_MESSAGE_ID)?.[1];
  if (sesId) {
    const sent = await findRow(
      admin.from('email_audit').select('template_type').eq('message_id', sesId)
    );
    if (sent) return !OTHER_KINDS.has(sent.template_type);
  }

  // The header as a whole too: a comma in the name splits the parsed address.
  const senders = new Set(
    [email.from?.address, email.headers.from]
      .filter((value) => value !== undefined)
      .map(normalizeAddress)
  );
  for (const address of senders) {
    const domain = address.slice(address.lastIndexOf('@') + 1);
    if (SIGN_IN_SENDERS.has(address) || SIGN_IN_SENDER_DOMAINS.has(domain)) {
      return true;
    }
    if (OWN_DOMAIN.test(domain)) {
      if (sesId) return true;
      const mailbox = await findRow(
        admin
          .schema('private')
          .from('mail_mailboxes')
          .select('id')
          .eq('address', address)
          .eq('status', 'active')
      );
      if (!mailbox) return true;
    } else if (sesId) {
      const workspaceSender = await findRow(
        admin
          .from('workspace_email_credentials')
          .select('id')
          .ilike('source_email', address)
      );
      if (workspaceSender) return true;
    }
  }
  return false;
}

/** Whether forwarding to this mailbox would hand a sign-in email to a catch-all. */
export async function isKeptFromForwarding(
  admin: AnyRecord,
  target: AnyRecord,
  email: SenderDetails
) {
  const catchAll = await findRow(
    admin
      .schema('private')
      .from('mail_domains')
      .select('id')
      .eq('catch_all_mailbox_id', target.id)
  );
  return Boolean(catchAll) && (await isSignInEmail(admin, email));
}
