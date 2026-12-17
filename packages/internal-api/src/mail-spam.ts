import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
  withMailApiBaseUrl,
} from './client';

export type MailSpamVerdict = 'not_spam' | 'spam';

/**
 * Reports a received message as spam or not spam. The sender address rule
 * applies to future mail and the message's thread moves between Inbox and
 * Spam.
 */
export function reportMailSpam(
  workspaceId: string,
  mailboxId: string,
  messageId: string,
  verdict: MailSpamVerdict,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(withMailApiBaseUrl(options)).json<{
    moved: number;
    ruleSaved: boolean;
    verdict: MailSpamVerdict;
  }>(
    `/api/v1/workspaces/${encodePathSegment(workspaceId)}/mail/mailboxes/${encodePathSegment(mailboxId)}/messages/${encodePathSegment(messageId)}/spam`,
    {
      method: 'POST',
      body: JSON.stringify({ verdict }),
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      credentials: 'include',
    }
  );
}
