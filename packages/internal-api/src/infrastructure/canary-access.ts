import { getInternalApiClient, type InternalApiClientOptions } from '../client';

// Each mutation carries the revision displayed to the administrator.

export interface CanaryInvitationView {
  id: string;
  email: string;
  state: 'invited' | 'active' | 'ended';
  invitedAt: string;
  acceptedAt: string | null;
  /** Until then it can be accepted, and afterwards used. */
  openUntil: string;
  endsAt: string;
  endedAt: string | null;
}

export interface CanaryBlockView {
  id: string;
  email: string;
  blockedAt: string;
}

export interface ListCanaryAccessResponse {
  items: CanaryInvitationView[];
  more: boolean;
  blocks: CanaryBlockView[];
  revision: number;
  team: { isOn: boolean; changedAt: string | null; changedBy: string | null };
  exceptions: {
    id: string;
    email: string;
    rule: 'allowed' | 'blocked';
    since: string;
    by: string | null;
  }[];
}

/** The caller makes the ID of a new entry, so a repeated request adds one. */
export type CanaryAccessChange =
  | { action: 'invite'; id: string; email: string; endsOn: string }
  | { action: 'team'; isOn: boolean }
  | { action: 'except'; id: string; email: string; rule: 'allowed' | 'blocked' }
  | { action: 'end' | 'forget' | 'unexcept'; id: string };

const PATH = '/api/v1/infrastructure/canary-access';

export function listCanaryAccess(
  before?: { invitedAt: string; id: string },
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<ListCanaryAccessResponse>(PATH, {
    cache: 'no-store',
    query: before && { before: before.invitedAt, beforeId: before.id },
  });
}

export function changeCanaryAccess(
  change: CanaryAccessChange & { requestId: string; revision: number },
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{
    ok: true;
    revision: number;
    item?: CanaryInvitationView | null;
  }>(PATH, {
    method: 'POST',
    body: JSON.stringify(change),
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
  });
}

export interface CanaryRecord {
  id: string;
  at: string;
  by: string | null;
  about: string | null;
  action:
    | 'team'
    | 'except'
    | 'unexcept'
    | 'invite'
    | 'accept'
    | 'end'
    | 'forget';
  from: string | null;
  to: string | null;
}
export interface DesktopInstallReport {
  installId: string;
  channel: 'stable' | 'nightly' | 'canary';
  version: string;
  build: number;
}
export interface CanaryInstallPerson {
  block: Pick<CanaryBlockView, 'id' | 'email'> | null;
  personId: string;
  email: string;
  access: 'team' | 'allowed' | 'invited' | 'blocked' | 'none';
  installs: (Omit<DesktopInstallReport, 'installId'> & {
    key: string;
    lastReportAt: string;
    state: 'recent' | 'unknown';
  })[];
}
export function listCanaryAccessRecord(
  before?: Pick<CanaryRecord, 'at' | 'id'>,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{
    items: CanaryRecord[];
    more: boolean;
  }>(PATH + '/record', {
    cache: 'no-store',
    query: before && { before: before.at, beforeId: before.id },
  });
}
export function listCanaryInstalls(
  after?: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{
    people: CanaryInstallPerson[];
    next: string | null;
  }>(PATH + '/installs', {
    cache: 'no-store',
    query: after ? { after } : undefined,
  });
}
function sendInstall(
  method: 'POST' | 'DELETE',
  body: DesktopInstallReport | Pick<DesktopInstallReport, 'installId'>,
  options: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<void>('/api/v1/desktop/installs', {
    method,
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
/** Provide the first-party bearer in defaultHeaders. Never send a session cookie. */
export function reportDesktopInstall(
  report: DesktopInstallReport,
  options: InternalApiClientOptions
) {
  return sendInstall('POST', report, options);
}
export function deleteDesktopInstall(
  installId: string,
  options: InternalApiClientOptions
) {
  return sendInstall('DELETE', { installId }, options);
}
