import {
  type InternalApiClientOptions,
  InternalApiError,
} from '@tuturuuu/internal-api/client';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { MeetQaGuestClient } from '../platform-qa-meet';
import type {
  CreateQaUsersResult,
  QaSessionResult,
  QaUser,
  QaUsersAdminClient,
} from '../platform-qa-users';
import { type FlagValue, getFlag } from './args';
import { runMeetQaCleanup, runMeetQaSession } from './qa-meet';
import {
  grantQaWorkspaceAdminCommand,
  listQaWorkspaceAdminCommand,
  revokeQaWorkspaceAdminCommand,
} from './qa-workspace-admin';
import {
  createQaSecretStore,
  keychainAvailable,
  type PasswordStore,
  type QaSecretStore,
  runDirectory,
  sessionFileName,
  writePrivateFile,
} from './qa-users-secrets';

const RUN_ID = /^[a-z0-9]{8}$/u;
const USER_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const MIN_TTL_SECONDS = 15 * 60;
const MAX_TTL_SECONDS = 72 * 60 * 60;

export interface QaCliOptions {
  client: {
    qa: { users: QaUsersAdminClient };
    getClientOptions?: (baseUrlOverride?: string) => InternalApiClientOptions;
  };
  flags: Record<string, FlagValue>;
  json: boolean;
  positionals: string[];
}

export interface QaCliDeps {
  secrets: QaSecretStore;
  keychain: boolean;
  write: (text: string) => void;
  now: () => number;
  meetGuestClient?: MeetQaGuestClient;
  execCommand?: (
    command: string,
    env: Record<string, string>
  ) => Promise<number>;
}

const defaultDeps = (): QaCliDeps => ({
  secrets: createQaSecretStore(),
  keychain: keychainAvailable(),
  write: (text) => process.stdout.write(text),
  now: Date.now,
});

/** Parses 15m..72h durations with m, h or d units into seconds. */
export function parseQaTtl(value: string) {
  const match = value.trim().match(/^(\d{1,4})([mhd])$/u);
  if (!match)
    throw new Error('Invalid --ttl. Use a duration such as 90m, 24h or 2d.');
  const seconds =
    Number(match[1]) *
    { m: 60, h: 3600, d: 86_400 }[match[2] as 'm' | 'h' | 'd'];
  if (seconds < MIN_TTL_SECONDS || seconds > MAX_TTL_SECONDS)
    throw new Error('--ttl must be between 15m and 72h.');
  return seconds;
}

/** Playwright storage state. Domain falls back to the session origin host. */
export function toStorageState(result: QaSessionResult, now = Date.now()) {
  const host = new URL(result.origin).hostname;
  return {
    cookies: result.cookies.map((cookie) => ({
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain ?? host,
      path: cookie.path || '/',
      expires:
        typeof cookie.maxAge === 'number'
          ? Math.floor(now / 1000) + cookie.maxAge
          : -1,
      httpOnly: cookie.httpOnly,
      secure: cookie.secure,
      sameSite: cookie.sameSite,
    })),
    origins: [],
  };
}

function toTokens(result: QaSessionResult) {
  return {
    userId: result.userId,
    email: result.email,
    runId: result.runId,
    origin: result.origin,
    accountExpiresAt: result.expiresAt,
    accessToken: result.session.accessToken,
    refreshToken: result.session.refreshToken,
    accessTokenExpiresAt: result.session.expiresAt,
  };
}

function emit(deps: QaCliDeps, json: boolean, value: unknown, human: string) {
  deps.write(json ? `${JSON.stringify(value, null, 2)}\n` : `${human}\n`);
}

function requireUserId(id: string | undefined) {
  if (!id || !USER_ID.test(id)) throw new Error('Pass a QA user ID (UUID).');
  return id;
}

function userLine(
  user: Pick<QaUser, 'email' | 'userId' | 'ordinal' | 'staff' | 'tier'>
) {
  return `  #${user.ordinal}  ${user.email}  ${user.userId}  ${user.tier}${user.staff ? '  staff' : ''}`;
}

async function create(
  options: QaCliOptions,
  deps: QaCliDeps,
  requireWorkspace = false
) {
  const { flags } = options;
  const count = Number(getFlag(flags, 'count') ?? '1');
  if (!Number.isInteger(count) || count < 1 || count > 50)
    throw new Error('--count must be an integer from 1 to 50.');
  const tier = (getFlag(flags, 'tier') ?? 'free').toLowerCase();
  if (tier !== 'free' && tier !== 'plus' && tier !== 'pro')
    throw new Error('--tier must be free, plus or pro.');
  const runId = getFlag(flags, 'run');
  const purpose = getFlag(flags, 'purpose');
  const ttl = getFlag(flags, 'ttl');
  if (runId && !RUN_ID.test(runId)) throw new Error('Invalid --run ID.');
  if (runId && (purpose || ttl))
    throw new Error(
      '--purpose and --ttl apply only to a new run; omit them with --run.'
    );
  if (!runId && (!purpose || !ttl))
    throw new Error(
      'A new run needs --purpose and --ttl (or pass --run <id>).'
    );
  const displayName = getFlag(flags, 'display-name')?.trim();
  if (flags['display-name'] !== undefined && !displayName) {
    throw new Error('Pass a non-empty --display-name.');
  }
  const requested = getFlag(flags, 'password-store');
  if (requested && requested !== 'keychain' && requested !== 'file')
    throw new Error('--password-store must be keychain or file.');
  const store: PasswordStore =
    (requested as PasswordStore | undefined) ??
    (deps.keychain ? 'keychain' : 'file');
  if (store === 'keychain' && !deps.keychain)
    throw new Error(
      'macOS Keychain is unavailable; use --password-store file.'
    );

  const result: CreateQaUsersResult = await options.client.qa.users.create({
    count,
    ...(displayName ? { displayName } : {}),
    tier,
    staff: flags.staff === true,
    workspace: flags.workspace === true,
    ...(runId ? { runId } : { purpose, ttlSeconds: parseQaTtl(ttl!) }),
  });
  const stored = result.users.length
    ? await deps.secrets.storePasswords(
        result.runId,
        result.users.map(({ userId, email, password }) => ({
          userId,
          email,
          password,
        })),
        store
      )
    : null;
  const users = result.users.map(({ password: _secret, ...user }) => user);
  const summary = {
    runId: result.runId,
    purpose: result.purpose,
    expiresAt: result.expiresAt,
    runWorkspaceId: result.runWorkspaceId,
    users,
    failed: result.failed,
    credentials: stored,
  };
  if (requireWorkspace && result.users.length && !result.runWorkspaceId) {
    throw new Error(`QA run ${result.runId} has no isolated workspace.`);
  }
  emit(
    deps,
    options.json,
    summary,
    [
      `Run ${result.runId} (${result.purpose}) expires ${result.expiresAt}`,
      ...(result.runWorkspaceId
        ? [`Run workspace: ${result.runWorkspaceId}`]
        : []),
      `Created ${users.length}:`,
      ...users.map(userLine),
      ...(result.failed.length
        ? [
            `Failed ${result.failed.length} (cleanup: ${result.failed.map((f) => f.cleanup).join(', ')}):`,
            ...result.failed.map(
              (f) =>
                `  ${f.email}  ${f.userId}${f.stage ? `  step: ${f.stage}` : ''}${f.code ? `  code: ${f.code}` : ''}`
            ),
          ]
        : []),
      ...(stored ? [`Passwords stored in ${stored.location}`] : []),
      ...(users.length
        ? [`Mint a browser session: ttr qa users session <user-id>`]
        : []),
    ].join('\n')
  );
  if (!users.length)
    throw new Error(
      `No QA accounts were created in run ${result.runId}; see the run ledger for failed steps.`
    );
  return summary;
}

async function mintSessionWithRetry(
  client: { qa: { users: QaUsersAdminClient } },
  userId: string,
  origin?: string
): Promise<QaSessionResult> {
  const mint = () => client.qa.users.session(userId, origin ? { origin } : {});
  const result = await mint().catch(async (error: unknown) => {
    const rateLimited =
      error instanceof InternalApiError
        ? (error as { status?: number; code?: string; retryAfter?: number })
        : null;
    if (
      !rateLimited ||
      rateLimited.status !== 429 ||
      rateLimited.code !== 'QA_AUTH_RATE_LIMITED' ||
      typeof rateLimited.retryAfter !== 'number' ||
      !Number.isFinite(rateLimited.retryAfter) ||
      rateLimited.retryAfter <= 0 ||
      rateLimited.retryAfter > 300
    ) {
      throw error;
    }
    await delay(Math.ceil(rateLimited.retryAfter) * 1_000);
    return mint();
  });
  if (result.userId !== userId || !RUN_ID.test(result.runId))
    throw new Error('Unexpected QA session response.');
  return result;
}

async function session(options: QaCliOptions, deps: QaCliDeps, id?: string) {
  const userId = requireUserId(id);
  const format = getFlag(options.flags, 'format') ?? 'storage-state';
  if (format !== 'storage-state' && format !== 'tokens')
    throw new Error('--format must be storage-state or tokens.');
  const origin = getFlag(options.flags, 'origin');
  const result = await mintSessionWithRetry(options.client, userId, origin);
  const out = getFlag(options.flags, 'out');
  const path = out
    ? resolve(out)
    : join(await runDirectory(result.runId), sessionFileName(userId, format));
  const contents =
    format === 'tokens' ? toTokens(result) : toStorageState(result, deps.now());
  await writePrivateFile(path, `${JSON.stringify(contents, null, 2)}\n`);
  const summary = {
    userId,
    email: result.email,
    runId: result.runId,
    format,
    path,
    accountExpiresAt: result.expiresAt,
    accessTokenExpiresAt: new Date(
      result.session.expiresAt * 1000
    ).toISOString(),
  };
  emit(
    deps,
    options.json,
    summary,
    `Wrote ${format} for ${result.email} to ${path} (0600). Account expires ${result.expiresAt}.`
  );
}

async function forget(deps: QaCliDeps, users: QaUser[], ids: string[]) {
  const byId = new Map(users.map((user) => [user.userId, user]));
  for (const id of ids) {
    const user = byId.get(id);
    if (user)
      await deps.secrets.removeUser(user.runId, user.userId, user.email);
  }
}

async function remove(options: QaCliOptions, deps: QaCliDeps, id?: string) {
  const userId = requireUserId(id);
  const { users }: { users: QaUser[] } = await options.client.qa.users.list({
    includeDeleted: true,
  });
  const result = await options.client.qa.users.delete(userId);
  if (result.outcome === 'deleted' || result.outcome === 'not_found')
    await forget(deps, users, [userId]);
  emit(deps, options.json, result, `${userId}: ${result.outcome}`);
  if (result.outcome === 'busy' || result.outcome === 'pending')
    process.exitCode = 1;
}

async function cleanup(options: QaCliOptions, deps: QaCliDeps) {
  const runId = getFlag(options.flags, 'run');
  const expired = options.flags.expired === true;
  if (Boolean(runId) === expired)
    throw new Error('Pass exactly one of --run <id> or --expired.');
  if (runId && !RUN_ID.test(runId)) throw new Error('Invalid --run ID.');
  const { users }: { users: QaUser[] } = await options.client.qa.users.list({
    ...(runId ? { runId } : {}),
    includeDeleted: true,
  });
  const result = await options.client.qa.users.cleanup(
    runId ? { runId } : { expired: true }
  );
  await forget(deps, users, result.deleted);
  emit(
    deps,
    options.json,
    result,
    result.fenced
      ? 'Cleanup is fenced (disabled in private.qa_test_user_control).'
      : `Deleted ${result.deleted.length}, pending ${result.pending.length}, skipped ${result.skipped.length}${typeof result.revokedAdminGrants === 'number' && result.revokedAdminGrants > 0 ? `, revoked ${result.revokedAdminGrants} admin grant(s)` : ''}.`
  );
  if (result.pending.length || result.skipped.length) process.exitCode = 1;
}

async function list(options: QaCliOptions, deps: QaCliDeps) {
  const runId = getFlag(options.flags, 'run');
  if (runId && !RUN_ID.test(runId)) throw new Error('Invalid --run ID.');
  const { users }: { users: QaUser[] } = await options.client.qa.users.list({
    ...(runId ? { runId } : {}),
    includeDeleted: options.flags['include-deleted'] === true,
  });
  emit(
    deps,
    options.json,
    { users },
    users.length
      ? users
          .map(
            (u) =>
              `${u.runId}  #${u.ordinal}  ${u.state}  ${u.tier}${u.staff ? ' staff' : ''}  ${u.email}  ${u.userId}  expires ${u.expiresAt}`
          )
          .join('\n')
      : 'No QA test users.'
  );
}

async function runProductQaCommand(options: QaCliOptions, deps: QaCliDeps) {
  const [command, subcommand, ...extra] = options.positionals;
  const { flags } = options;
  const product = getFlag(flags, 'product') ?? 'tuturuuu';
  if (
    flags.product === true ||
    (product !== 'tuturuuu' && product !== 'meet')
  ) {
    throw new Error('Supported QA products are tuturuuu and meet.');
  }

  const issue = command === 'account' && subcommand === 'issue';
  const mint = command === 'session' && subcommand === undefined;
  const listing = command === 'list' && subcommand === undefined;
  const sweeping = command === 'cleanup' && subcommand === undefined;
  if (extra.length || !(issue || mint || listing || sweeping)) {
    throw new Error('Unknown QA command. Run `ttr qa --help`.');
  }

  const allowed = ['product', 'json'];
  const booleanFlags = new Set(['json']);
  if (issue || mint) allowed.push('role', 'ttl', 'workspace', 'display-name');
  if (mint) allowed.push('out');
  if (product === 'meet' && mint) {
    allowed.push('guest-verified', 'meeting', 'run', 'origin', 'fresh', 'exec');
    booleanFlags.add('guest-verified');
    booleanFlags.add('fresh');
  }
  if (product === 'meet' && sweeping) {
    allowed.push('run', 'meeting', 'session', 'origin');
  }
  for (const key of Object.keys(flags)) {
    if (!allowed.includes(key)) {
      throw new Error(
        'Unsupported or missing QA option value. Run `ttr qa --help`.'
      );
    }
    if (!booleanFlags.has(key) && !getFlag(flags, key)) {
      throw new Error(
        'Unsupported or missing QA option value. Run `ttr qa --help`.'
      );
    }
  }

  if (listing) return list({ ...options, flags: {} }, deps);
  if (sweeping) {
    if (product === 'meet') {
      await runMeetQaCleanup({
        client: options.client,
        meetGuestClient: deps.meetGuestClient,
        flags,
        json: options.json,
        write: deps.write,
        now: deps.now,
      });
      return;
    }
    return cleanup({ ...options, flags: { expired: true } }, deps);
  }
  if (product === 'meet' && mint) {
    await runMeetQaSession({
      client: options.client,
      meetGuestClient: deps.meetGuestClient,
      flags,
      json: options.json,
      write: deps.write,
      now: deps.now,
      execCommand: deps.execCommand,
      mintMemberSession: async ({
        ttlSeconds,
        displayName,
        origin,
        runId: existingRunId,
        role,
      }) => {
        const account = await create(
          {
            ...options,
            flags: {
              ...(existingRunId
                ? { run: existingRunId }
                : {
                    purpose: 'fleet-meet',
                    ttl: `${Math.round(ttlSeconds / 60)}m`,
                  }),
              workspace: true,
              ...(displayName ? { 'display-name': displayName } : {}),
              'password-store': 'file',
            },
          },
          { ...deps, write: () => {} },
          role !== 'admin'
        );
        const [user] = account.users;
        if (!user) throw new Error('The QA account could not be created.');
        const rollbackAdminUser = async (cause: unknown): Promise<never> => {
          const deletion = await options.client.qa.users
            .delete(user.userId)
            .catch(() => null);
          if (
            deletion?.outcome !== 'deleted' &&
            deletion?.outcome !== 'not_found'
          ) {
            throw new Error(
              `Meet QA admin session failed and user cleanup is unconfirmed. Check run ${account.runId} and clean up user ${user.userId}.`,
              { cause }
            );
          }
          await deps.secrets.removeUser(account.runId, user.userId, user.email);
          throw cause;
        };

        if (role === 'admin' && !account.runWorkspaceId) {
          return rollbackAdminUser(
            new Error(`QA run ${account.runId} has no isolated workspace.`)
          );
        }

        let adminGrant:
          | Awaited<ReturnType<QaUsersAdminClient['grantWorkspaceAdmin']>>
          | undefined;
        if (role === 'admin' && account.runWorkspaceId) {
          try {
            adminGrant = await options.client.qa.users.grantWorkspaceAdmin(
              user.userId,
              { workspaceId: account.runWorkspaceId, ttlSeconds }
            );
          } catch (error) {
            return rollbackAdminUser(error);
          }
        }

        try {
          const minted = await mintSessionWithRetry(
            options.client,
            user.userId,
            origin
          );
          return {
            session: minted,
            workspaceId: account.runWorkspaceId ?? undefined,
            ...(adminGrant
              ? {
                  adminGrantId: adminGrant.grantId,
                  adminGrantExpiresAt: adminGrant.expiresAt,
                }
              : {}),
          };
        } catch (cause) {
          if (role === 'admin') {
            return rollbackAdminUser(
              new Error(
                'Meet QA admin session issuance failed. The temporary user was cleaned up.',
                { cause }
              )
            );
          }
          throw new Error(
            `Session issuance failed for QA user ${user.userId} in run ${account.runId}. Recover with \`ttr qa users session\` or clean up the run.`,
            { cause }
          );
        }
      },
    });
    return;
  }
  if (getFlag(flags, 'role') !== 'member') {
    throw new Error('Tuturuuu and Meet support --role member.');
  }
  if ((getFlag(flags, 'workspace') ?? 'qa') !== 'qa') {
    throw new Error('Only --workspace qa is supported.');
  }
  const out = getFlag(flags, 'out');
  if (mint && !out) throw new Error('Pass --out <storageState.json>.');

  // Both surfaces use the same ledger. A new run always gets its own workspace.
  const ttl = getFlag(flags, 'ttl') ?? '2h';
  if (parseQaTtl(ttl) > 7200)
    throw new Error('Product QA accounts expire within 2h.');
  const account = await create(
    {
      ...options,
      flags: {
        purpose: product === 'meet' ? 'fleet-meet' : 'fleet-tuturuuu',
        ttl,
        workspace: true,
        ...(flags['display-name']
          ? { 'display-name': flags['display-name'] }
          : {}),
        'password-store': 'file',
      },
    },
    mint ? { ...deps, write: () => {} } : deps,
    true
  );
  if (!mint) return;

  const user = account.users[0];
  if (!user) throw new Error('The QA account could not be created.');
  try {
    await session(
      {
        ...options,
        flags: {
          ...(out ? { out } : {}),
          origin:
            product === 'meet'
              ? 'https://meet.tuturuuu.com'
              : 'https://tuturuuu.com',
        },
      },
      deps,
      user.userId
    );
  } catch {
    throw new Error(
      `Session issuance failed for QA user ${user.userId} in run ${account.runId}. Recover with \`ttr qa users session\` or clean up the run.`
    );
  }
}

async function grantLinkedUpskiiClass(
  options: QaCliOptions,
  deps: QaCliDeps,
  userId: string | undefined
) {
  const operationId = getFlag(options.flags, 'operation-id')?.toLowerCase();
  const classId = getFlag(options.flags, 'class-id')?.toLowerCase();
  const upskiiUserId = getFlag(options.flags, 'upskii-user-id')?.toLowerCase();
  const linkId = getFlag(options.flags, 'link-id')?.toLowerCase();
  userId = userId?.toLowerCase();
  if (
    !userId ||
    !USER_ID.test(userId) ||
    !operationId ||
    !USER_ID.test(operationId) ||
    !classId ||
    !USER_ID.test(classId) ||
    !upskiiUserId ||
    !USER_ID.test(upskiiUserId) ||
    !linkId ||
    !USER_ID.test(linkId)
  )
    throw new Error(
      'Provide the QA host, disposable teacher, class, link and operation UUIDs.'
    );

  const grant = await options.client.qa.users.grantUpskiiLiveClass(userId, {
    operationId,
    classId,
    upskiiUserId,
    linkId,
  });
  if (
    grant.operationId !== operationId ||
    grant.classId !== classId ||
    grant.linkId !== linkId ||
    grant.upskiiUserId !== upskiiUserId ||
    grant.tuturuuuUserId !== userId ||
    !(Date.parse(grant.expiresAt) > deps.now())
  )
    throw new Error('QA grant response did not match the active operation.');

  deps.write(
    options.json
      ? `${JSON.stringify(grant)}\n`
      : `QA grant for class ${classId} expires ${grant.expiresAt}.\n`
  );
}

/** `ttr qa users <create|list|session|delete|cleanup>`; positionals start after `qa`. */
export async function runQaCommand(
  options: QaCliOptions,
  deps: QaCliDeps = defaultDeps()
) {
  const [resource, action = 'list', id] = options.positionals;
  if (resource !== 'users') return runProductQaCommand(options, deps);
  if (action === 'create') return create(options, deps);
  if (action === 'list') return list(options, deps);
  if (action === 'session') return session(options, deps, id);
  if (action === 'delete') return remove(options, deps, id);
  if (action === 'cleanup') return cleanup(options, deps);
  if (action === 'grant-upskii-class')
    return grantLinkedUpskiiClass(options, deps, id);
  if (action === 'grant-workspace-admin')
    return grantQaWorkspaceAdminCommand(options, deps, id);
  if (action === 'revoke-workspace-admin')
    return revokeQaWorkspaceAdminCommand(options, deps, id);
  if (action === 'list-workspace-admin')
    return listQaWorkspaceAdminCommand(options, deps, id);
  throw new Error(`Unknown qa users action: ${action}`);
}

export function qaHelp(action?: string) {
  const usage: Record<string, string> = {
    create:
      'ttr qa users create --count N [--tier free|plus|pro] [--staff] [--workspace]\n    (--purpose <slug> --ttl <15m..72h> | --run <id>) [--display-name <name>] [--password-store keychain|file] [--json]',
    'grant-upskii-class':
      'ttr qa users grant-upskii-class <host-id> --upskii-user-id <teacher-id> --class-id <class-id> --link-id <link-id> --operation-id <uuid> [--json]',
    'grant-workspace-admin':
      'ttr qa users grant-workspace-admin <user-id> --workspace <ws-id> [--ttl <1m..4h>] [--json]',
    'revoke-workspace-admin':
      'ttr qa users revoke-workspace-admin <user-id> [--workspace <ws-id>] [--json]',
    'list-workspace-admin':
      'ttr qa users list-workspace-admin <user-id> [--include-revoked] [--json]',
    list: 'ttr qa users list [--run <id>] [--include-deleted] [--json]',
    session:
      'ttr qa users session <user-id> [--origin <https-url>] [--format storage-state|tokens] [--out <path>] [--json]',
    delete: 'ttr qa users delete <user-id> [--json]',
    cleanup: 'ttr qa users cleanup (--run <id> | --expired) [--json]',
  };
  const lines =
    action && usage[action]
      ? [`  ${usage[action]}`]
      : Object.values(usage).map((line) => `  ${line}`);
  return `QA test users (root permission manage_qa_test_users)

  ttr qa account issue --product <tuturuuu|meet> --role member [--ttl 2h] [--workspace qa] [--display-name <name>] [--json]
  ttr qa session --product tuturuuu --role member --out <storageState.json> [--display-name <name>] [--json]
  ttr qa session --product meet [--role <member|admin>] [--ttl 60m] [--run <id>] [--fresh] [--exec "<cmd>"] --out <storageState.json> [--display-name <name>] [--json]
  ttr qa session --product meet --guest-verified --meeting <meeting-id> [--ttl 60m] [--run <id>] [--fresh] [--exec "<cmd>"] --out <storageState.json> [--display-name <name>] [--json]
  ttr qa upskii --help
  ttr qa account issue --product upskii --role <teacher|student> [--json]
  ttr qa session --product upskii --role <teacher|student> --out <storageState.json> [--json]
  ttr qa list [--product <tuturuuu|meet>] [--json]
  ttr qa list --product upskii [--run <label>] [--state active|expired] [--json]
  ttr qa cleanup --product upskii [--run <label>] [--yes] [--json]
  ttr qa cleanup [--product <tuturuuu|meet>] [--run <id>] [--meeting <meeting-id>] [--json]

${lines.join('\n')}

Accounts carry an immutable QA marker, reserved qa+<run>-<n> addresses and a run
expiry (default cleanup deletes them automatically). --staff uses @tuturuuu.com
(max 5 per run); participants use @tutur3u.com. --workspace adds the run to a
shared [QA] workspace owned by the run's first account. Passwords go only to the
macOS Keychain (service tuturuuu-qa) or 0600 files under ~/.tuturuuu/qa;
sessions are written as 0600 Playwright storage state. Secrets never print.
`;
}
