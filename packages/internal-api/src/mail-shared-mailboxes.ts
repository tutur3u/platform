import {
  getInternalApiClient,
  type InternalApiClientOptions,
  withMailApiBaseUrl,
} from './client';
import { jsonHeaders, mailboxPath, workspaceMailPath } from './mail-paths';
import type {
  CreateSharedMailboxPayload,
  MailMailbox,
  MailMailboxMemberCandidate,
} from './mail-types';

export async function createSharedMailbox(
  workspaceId: string,
  payload: CreateSharedMailboxPayload,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(withMailApiBaseUrl(options));
  return client.json<{ auditId: string; mailbox: MailMailbox }>(
    workspaceMailPath(workspaceId, '/mailboxes'),
    {
      body: JSON.stringify(payload),
      cache: 'no-store',
      credentials: 'include',
      headers: jsonHeaders(),
      method: 'POST',
    }
  );
}

export async function deleteSharedMailbox(
  workspaceId: string,
  mailboxId: string,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(withMailApiBaseUrl(options));
  return client.json<{
    address: string;
    auditId: string;
    deleted: true;
    mailboxId: string;
  }>(mailboxPath(workspaceId, mailboxId), {
    cache: 'no-store',
    credentials: 'include',
    method: 'DELETE',
  });
}

/** People eligible to join a shared mailbox; only its owners may list them. */
export async function listMailMailboxMemberCandidates(
  workspaceId: string,
  mailboxId: string,
  query: string,
  options?: InternalApiClientOptions
) {
  const client = getInternalApiClient(withMailApiBaseUrl(options));
  const search = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
  return client.json<{ candidates: MailMailboxMemberCandidate[] }>(
    mailboxPath(workspaceId, mailboxId, `/members/candidates${search}`),
    { cache: 'no-store', credentials: 'include' }
  );
}
