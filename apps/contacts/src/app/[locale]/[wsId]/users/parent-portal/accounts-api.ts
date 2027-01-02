import {
  encodePathSegment,
  getInternalApiClient,
} from '@tuturuuu/internal-api/client';
import type { ParentPortalPage } from './api';

export const ACCOUNT_STATES = [
  'attention',
  'none',
  'invited',
  'verified',
] as const;
export type AccountState = (typeof ACCOUNT_STATES)[number];

export type ParentStatus =
  | 'invited'
  | 'expired'
  | 'cancelled'
  | 'to_verify'
  | 'verified'
  | 'stopped'
  | 'unavailable'
  | 'account_deleted';

export type StudentParent = {
  /** Null for a parent linked outside this list. */
  guardianId: string | null;
  linkId: string | null;
  /** Null unless staff verified the parent and did not stop since. */
  verificationId: string | null;
  name: string | null;
  email: string | null;
  status: ParentStatus;
  /** The accepted link still works, so no new invite is needed. */
  linkActive: boolean;
  expiresAt: string | null;
};

export type StudentAccounts = {
  contactId: string;
  name: string | null;
  state: AccountState;
  classes: string[];
  parents: StudentParent[];
};

export type AccountList = {
  counts: Record<AccountState | 'all', number>;
  students: StudentAccounts[];
  page: ParentPortalPage;
};

export type AccountFilters = {
  search: string;
  classId: string;
  state: AccountState | '';
};

export type AccountChange =
  | {
      action: 'invite';
      contactId: string;
      guardianId?: string;
      linkId?: string;
      name: string;
      email: string;
    }
  | { action: 'cancel'; guardianId: string }
  | { action: 'disconnect'; linkId: string }
  | { action: 'rename'; guardianId?: string; linkId?: string; name: string }
  | { action: 'remove'; guardianId?: string; linkId?: string };

const api = getInternalApiClient();
const path = (wsId: string) =>
  `/api/v1/workspaces/${encodePathSegment(wsId)}/parent-portal/accounts`;

/** Answers the last page when the asked one is gone after a change. */
export async function listAccounts(
  wsId: string,
  { classId, search, state }: AccountFilters,
  offset: number
) {
  const read = (from: number) => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('q', search.trim());
    if (classId) params.set('classId', classId);
    if (state) params.set('state', state);
    if (from > 0) params.set('offset', String(from));
    const query = params.toString();
    return api.json<AccountList>(`${path(wsId)}${query && `?${query}`}`, {
      cache: 'no-store',
    });
  };
  const list = await read(offset);
  const { limit, total } = list.page;
  return offset > 0 && offset >= total
    ? read(Math.max(0, Math.ceil(total / limit) - 1) * limit)
    : list;
}

export function changeAccount(wsId: string, change: AccountChange) {
  return api.json<unknown>(path(wsId), {
    body: JSON.stringify(change),
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    method: 'POST',
  });
}

const FAILURES: Record<string, string> = {
  email_failed: 'accounts.error.email_failed',
  family_unavailable: 'family_unavailable',
  invite_recent: 'accounts.error.invite_recent',
  own_family: 'own_family',
  parent_exists: 'accounts.error.parent_exists',
  parent_limit: 'accounts.error.parent_limit',
  parent_linked: 'accounts.error.parent_linked',
  portal_disabled: 'portal_disabled',
};

/** The message that says why a change was refused. */
export function accountFailure(error: unknown) {
  const { code } = (error ?? {}) as { code?: unknown };
  return (typeof code === 'string' && FAILURES[code]) || 'action_failed';
}

/** The parent is on the list now, but nobody received the invite. */
export const isUnsentInvite = (error: unknown) =>
  (error as { code?: unknown } | null)?.code === 'email_failed';
