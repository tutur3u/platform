import type { QaUsersAdminClient } from '../platform-qa-users';
import { type FlagValue, getFlag } from './args';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const ROOT_WORKSPACE_ID = '00000000-0000-0000-0000-000000000000';

export const QA_WORKSPACE_ADMIN_MIN_TTL_SECONDS = 60;
export const QA_WORKSPACE_ADMIN_DEFAULT_TTL_SECONDS = 60 * 60;
export const QA_WORKSPACE_ADMIN_MAX_TTL_SECONDS = 4 * 60 * 60;

export interface QaWorkspaceAdminCliOptions {
  client: { qa: { users: QaUsersAdminClient } };
  flags: Record<string, FlagValue>;
  json: boolean;
}

export interface QaWorkspaceAdminCliDeps {
  write: (text: string) => void;
}

/** Parses 1m..4h durations (m or h) into seconds; defaults to 60m. */
export function parseQaWorkspaceAdminTtl(value: string | undefined): number {
  if (value === undefined) return QA_WORKSPACE_ADMIN_DEFAULT_TTL_SECONDS;
  const match = value.trim().match(/^(\d{1,4})([mh])$/u);
  if (!match) {
    throw new Error(
      'Invalid --ttl for QA workspace admin. Use e.g. 30m, 60m, or 4h.'
    );
  }
  const seconds = Number(match[1]) * (match[2] === 'h' ? 3600 : 60);
  if (
    seconds < QA_WORKSPACE_ADMIN_MIN_TTL_SECONDS ||
    seconds > QA_WORKSPACE_ADMIN_MAX_TTL_SECONDS
  ) {
    throw new Error('QA workspace admin --ttl must be between 1m and 4h.');
  }
  return seconds;
}

function requireUuid(value: string | undefined, message: string): string {
  const normalized = value?.trim().toLowerCase();
  if (!normalized || !UUID.test(normalized)) throw new Error(message);
  return normalized;
}

function emit(
  deps: QaWorkspaceAdminCliDeps,
  json: boolean,
  value: unknown,
  human: string
) {
  deps.write(json ? `${JSON.stringify(value, null, 2)}\n` : `${human}\n`);
}

export async function grantQaWorkspaceAdminCommand(
  options: QaWorkspaceAdminCliOptions,
  deps: QaWorkspaceAdminCliDeps,
  id: string | undefined
) {
  const userId = requireUuid(id, 'Pass a QA user ID (UUID).');
  const workspaceId = requireUuid(
    getFlag(options.flags, 'workspace'),
    'Pass the target QA workspace UUID with --workspace <ws-id>.'
  );
  if (workspaceId === ROOT_WORKSPACE_ID) {
    throw new Error(
      'QA workspace admin grants cannot target the root workspace.'
    );
  }
  const ttlSeconds = parseQaWorkspaceAdminTtl(getFlag(options.flags, 'ttl'));
  const grant = await options.client.qa.users.grantWorkspaceAdmin(userId, {
    workspaceId,
    ttlSeconds,
  });
  emit(
    deps,
    options.json,
    grant,
    `Granted non-owner workspace admin (${grant.grantId}) to ${grant.email} in QA workspace ${grant.workspaceId}. Expires ${grant.expiresAt}.`
  );
}

export async function revokeQaWorkspaceAdminCommand(
  options: QaWorkspaceAdminCliOptions,
  deps: QaWorkspaceAdminCliDeps,
  id: string | undefined
) {
  const userId = requireUuid(id, 'Pass a QA user ID (UUID).');
  const rawWorkspace = getFlag(options.flags, 'workspace');
  const workspaceId = rawWorkspace
    ? requireUuid(
        rawWorkspace,
        'Pass a valid QA workspace UUID with --workspace <ws-id>.'
      )
    : undefined;
  const result = await options.client.qa.users.revokeWorkspaceAdmin(
    userId,
    workspaceId ? { workspaceId } : {}
  );
  emit(
    deps,
    options.json,
    result,
    `Revoked ${result.revokedCount} QA workspace admin grant(s) for ${userId}.`
  );
}

export async function listQaWorkspaceAdminCommand(
  options: QaWorkspaceAdminCliOptions,
  deps: QaWorkspaceAdminCliDeps,
  id: string | undefined
) {
  const userId = requireUuid(id, 'Pass a QA user ID (UUID).');
  const includeRevoked = options.flags['include-revoked'] === true;
  const result = await options.client.qa.users.listWorkspaceAdminGrants(
    userId,
    { includeRevoked }
  );
  emit(
    deps,
    options.json,
    result,
    result.grants.length
      ? result.grants
          .map(
            (g) =>
              `${g.grantId}  ${g.active ? 'active' : (g.revokeReason ?? 'expired')}  ws=${g.workspaceId}  role=${g.roleId}  expires ${g.expiresAt}`
          )
          .join('\n')
      : 'No QA workspace admin grants.'
  );
}
