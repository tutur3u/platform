import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { InternalApiClientOptions } from '@tuturuuu/internal-api/client';
import {
  MeetQaGuestClient,
  type MeetQaGuestSessionResult,
  resolveMeetOrigin,
} from '../platform-qa-meet';
import type {
  QaSessionCookie,
  QaSessionResult,
  QaUsersAdminClient,
} from '../platform-qa-users';
import { type FlagValue, getFlag } from './args';
import { cleanupQaRun, describeRunWorkspace } from './qa-cleanup-workspace';
import {
  ensurePrivateDirectory,
  qaHome,
  readPrivateJsonFile,
  writePrivateFile,
} from './qa-users-secrets';

const RUN_ID = /^[a-z0-9]{8}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export const MEET_QA_MIN_TTL_SECONDS = 60;
export const MEET_QA_MEMBER_MIN_TTL_SECONDS = 15 * 60;
export const MEET_QA_MAX_TTL_SECONDS = 60 * 60;
export const MEET_QA_ADMIN_MAX_TTL_SECONDS = 4 * 60 * 60;
/** Minimum remaining lifetime required to reuse a cached session without re-verifying. */
const CACHE_HEADROOM_MS = 5 * 60 * 1000;

export interface MeetQaCachedSession {
  version: 1;
  mode: 'member' | 'guest-verified';
  role?: 'member' | 'admin' | 'guest';
  origin: string;
  runId: string;
  expiresAt: string;
  accessTokenExpiresAt?: string;
  userId?: string;
  email?: string;
  workspaceId?: string;
  adminGrantId?: string;
  adminGrantExpiresAt?: string;
  sessionId?: string;
  meetingId?: string;
  guestId?: string;
  displayName?: string;
  qaTag: string;
  excludeAnalytics: true;
  excludeBilling: true;
  turnstileVerified?: boolean;
  storageState: {
    cookies: Array<{
      name: string;
      value: string;
      domain: string;
      path: string;
      expires: number;
      httpOnly: boolean;
      secure: boolean;
      sameSite: 'Lax' | 'Strict' | 'None';
    }>;
    origins: [];
  };
}

export interface MeetQaMintedMemberSession {
  session: QaSessionResult;
  workspaceId?: string;
  adminGrantId?: string;
  adminGrantExpiresAt?: string;
}

export interface MeetQaCommandOptions {
  client: {
    qa: { users: QaUsersAdminClient };
    getClientOptions?: (baseUrlOverride?: string) => InternalApiClientOptions;
  };
  meetGuestClient?: MeetQaGuestClient;
  flags: Record<string, FlagValue>;
  json: boolean;
  write: (text: string) => void;
  now: () => number;
  execCommand?: (
    command: string,
    env: Record<string, string>
  ) => Promise<number>;
  mintMemberSession: (input: {
    ttlSeconds: number;
    displayName?: string;
    origin: string;
    runId?: string;
    role: 'member' | 'admin';
  }) => Promise<MeetQaMintedMemberSession>;
}

export function parseMeetQaTtl(
  value: string,
  guestVerified: boolean,
  workspaceAdmin = false
): number {
  const match = value.trim().match(/^(\d{1,4})([mh])$/u);
  if (!match) {
    throw new Error('Invalid --ttl for Meet QA. Use e.g. 15m, 30m, or 60m.');
  }
  const seconds = Number(match[1]) * (match[2] === 'h' ? 3600 : 60);
  const min = guestVerified
    ? MEET_QA_MIN_TTL_SECONDS
    : MEET_QA_MEMBER_MIN_TTL_SECONDS;
  const max = workspaceAdmin
    ? MEET_QA_ADMIN_MAX_TTL_SECONDS
    : MEET_QA_MAX_TTL_SECONDS;
  if (seconds < min || seconds > max) {
    throw new Error(
      guestVerified
        ? 'Meet QA guest --ttl must be between 1m and 60m.'
        : workspaceAdmin
          ? 'Meet QA admin --ttl must be between 15m and 4h.'
          : 'Meet QA member --ttl must be between 15m and 60m.'
    );
  }
  return seconds;
}

function cacheDirectory() {
  return join(qaHome(), 'meet-cache');
}

function cacheFilePath(cacheKey: string) {
  const hash = createHash('sha256').update(cacheKey).digest('hex').slice(0, 24);
  return join(cacheDirectory(), `${hash}.json`);
}

function cookiesToStorageState(
  origin: string,
  cookies: QaSessionCookie[],
  now: number
): MeetQaCachedSession['storageState'] {
  const host = new URL(origin).hostname;
  return {
    cookies: cookies.map((cookie) => ({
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

function isCacheValid(entry: MeetQaCachedSession, now: number): boolean {
  const accountExp = Date.parse(entry.expiresAt);
  if (!Number.isFinite(accountExp) || accountExp <= now + CACHE_HEADROOM_MS) {
    return false;
  }
  if (entry.accessTokenExpiresAt) {
    const tokenExp = Date.parse(entry.accessTokenExpiresAt);
    if (!Number.isFinite(tokenExp) || tokenExp <= now + CACHE_HEADROOM_MS) {
      return false;
    }
  }
  return (
    Array.isArray(entry.storageState?.cookies) &&
    entry.storageState.cookies.length > 0
  );
}

async function readCachedSession(
  cacheKey: string,
  now: number
): Promise<MeetQaCachedSession | null> {
  const raw = await readPrivateJsonFile(cacheFilePath(cacheKey)).catch(
    () => undefined
  );
  if (!raw || typeof raw !== 'object') return null;
  const entry = raw as Partial<MeetQaCachedSession>;
  if (entry.version !== 1 || !entry.expiresAt || !entry.runId) return null;
  return isCacheValid(entry as MeetQaCachedSession, now)
    ? (entry as MeetQaCachedSession)
    : null;
}

async function writeCachedSession(
  cacheKey: string,
  entry: MeetQaCachedSession
) {
  await ensurePrivateDirectory(qaHome());
  await ensurePrivateDirectory(cacheDirectory());
  await writePrivateFile(
    cacheFilePath(cacheKey),
    `${JSON.stringify(entry, null, 2)}\n`
  );
}

async function listCachedMeetSessions(): Promise<
  Array<{ file: string; entry: MeetQaCachedSession }>
> {
  const dir = cacheDirectory();
  const names = await readdir(dir).catch(() => []);
  const results: Array<{ file: string; entry: MeetQaCachedSession }> = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const file = join(dir, name);
    const parsed = await readPrivateJsonFile(file).catch(() => undefined);
    if (
      parsed &&
      typeof parsed === 'object' &&
      (parsed as Partial<MeetQaCachedSession>).version === 1
    ) {
      results.push({ file, entry: parsed as MeetQaCachedSession });
    }
  }
  return results;
}

function createMeetGuestClient(
  options: MeetQaCommandOptions,
  origin: string
): MeetQaGuestClient {
  if (options.meetGuestClient) return options.meetGuestClient;
  if (!options.client.getClientOptions) {
    throw new Error(
      'Meet QA guest client requires an authenticated CLI client.'
    );
  }
  return new MeetQaGuestClient(options.client.getClientOptions(origin));
}

function defaultExecCommand(
  command: string,
  env: Record<string, string>
): Promise<number> {
  return new Promise((resolveCode, reject) => {
    const child = spawn(command, {
      shell: true,
      stdio: 'inherit',
      env: { ...process.env, ...env },
    });
    const forward = (signal: NodeJS.Signals) => {
      if (!child.killed) child.kill(signal);
    };
    process.once('SIGINT', forward);
    process.once('SIGTERM', forward);
    child.on('error', (error) => {
      process.off('SIGINT', forward);
      process.off('SIGTERM', forward);
      reject(error);
    });
    child.on('close', (code) => {
      process.off('SIGINT', forward);
      process.off('SIGTERM', forward);
      resolveCode(code ?? 1);
    });
  });
}

async function teardownMeetQaSession(
  options: MeetQaCommandOptions,
  entry: MeetQaCachedSession,
  outPath: string,
  cacheKey: string
) {
  try {
    if (entry.mode === 'guest-verified' && entry.meetingId && entry.sessionId) {
      const guestClient = createMeetGuestClient(options, entry.origin);
      await guestClient.revokeGuestSession(entry.meetingId, {
        sessionId: entry.sessionId,
      });
    } else if (entry.mode === 'member' && entry.userId) {
      await options.client.qa.users.delete(entry.userId);
    }
  } finally {
    await rm(outPath, { force: true }).catch(() => undefined);
    await rm(cacheFilePath(cacheKey), { force: true }).catch(() => undefined);
  }
}

export async function runMeetQaSession(options: MeetQaCommandOptions) {
  const { flags } = options;
  const guestVerified = flags['guest-verified'] === true;
  const fresh = flags.fresh === true;
  const out = getFlag(flags, 'out');
  if (!out) throw new Error('Pass --out <storageState.json>.');
  const outPath = resolve(out);

  const role = getFlag(flags, 'role') ?? (guestVerified ? 'guest' : 'member');
  if (guestVerified && role !== 'guest') {
    throw new Error(
      '--guest-verified only supports --role guest (or omit --role).'
    );
  }
  if (!guestVerified && role !== 'member' && role !== 'admin') {
    throw new Error(
      'Meet signed-in QA sessions support --role member or --role admin.'
    );
  }
  if ((getFlag(flags, 'workspace') ?? 'qa') !== 'qa') {
    throw new Error('Only --workspace qa is supported.');
  }

  const runId = getFlag(flags, 'run');
  if (runId && !RUN_ID.test(runId)) throw new Error('Invalid --run ID.');
  if (!guestVerified && role === 'admin' && !runId) {
    throw new Error(
      'Meet QA --role admin requires --run <id> targeting an existing QA run workspace owned by another QA account.'
    );
  }

  const meetingId = getFlag(flags, 'meeting');
  if (guestVerified) {
    if (!meetingId || !UUID.test(meetingId)) {
      throw new Error('Pass --meeting <meeting-uuid> with --guest-verified.');
    }
  } else if (meetingId) {
    throw new Error('--meeting applies only with --guest-verified.');
  }

  const rawTtl = getFlag(flags, 'ttl') ?? '60m';
  const ttlSeconds = parseMeetQaTtl(rawTtl, guestVerified, role === 'admin');
  const displayName = getFlag(flags, 'display-name')?.trim();
  if (flags['display-name'] !== undefined && !displayName) {
    throw new Error('Pass a non-empty --display-name.');
  }

  const baseUrl = options.client.getClientOptions?.().baseUrl;
  const origin = resolveMeetOrigin(baseUrl, getFlag(flags, 'origin'));
  const cacheKey = guestVerified
    ? `meet:guest:${origin}:${meetingId!.toLowerCase()}:${runId ?? 'default'}`
    : `meet:member:${origin}:${role}:${runId ?? 'default'}`;

  let entry: MeetQaCachedSession | null = fresh
    ? null
    : await readCachedSession(cacheKey, options.now());
  let cached = Boolean(entry);

  if (!entry) {
    if (guestVerified) {
      const guestClient = createMeetGuestClient(options, origin);
      const issued: MeetQaGuestSessionResult =
        await guestClient.issueGuestSession(meetingId!.toLowerCase(), {
          ...(displayName ? { displayName } : {}),
          ttlSeconds,
          ...(runId ? { runId } : {}),
        });
      entry = {
        version: 1,
        mode: 'guest-verified',
        origin: issued.origin,
        runId: issued.runId,
        sessionId: issued.sessionId,
        meetingId: issued.meetingId,
        guestId: issued.guestId,
        displayName: issued.displayName,
        qaTag: issued.qaTag,
        expiresAt: issued.expiresAt,
        excludeAnalytics: true,
        excludeBilling: true,
        turnstileVerified: issued.turnstileVerified,
        storageState: cookiesToStorageState(
          issued.origin,
          issued.cookies,
          options.now()
        ),
      };
    } else {
      const mintedResult = await options.mintMemberSession({
        ttlSeconds,
        ...(displayName ? { displayName } : {}),
        origin,
        ...(runId ? { runId } : {}),
        role: role as 'member' | 'admin',
      });
      const minted = mintedResult.session;
      entry = {
        version: 1,
        mode: 'member',
        role: role as 'member' | 'admin',
        origin: minted.origin,
        runId: minted.runId,
        userId: minted.userId,
        email: minted.email,
        ...(mintedResult.workspaceId
          ? { workspaceId: mintedResult.workspaceId }
          : {}),
        ...(mintedResult.adminGrantId
          ? {
              adminGrantId: mintedResult.adminGrantId,
              adminGrantExpiresAt: mintedResult.adminGrantExpiresAt,
            }
          : {}),
        qaTag:
          role === 'admin'
            ? `qa-meet-admin:${minted.runId}`
            : `qa-meet-member:${minted.runId}`,
        expiresAt: mintedResult.adminGrantExpiresAt ?? minted.expiresAt,
        accessTokenExpiresAt: new Date(
          minted.session.expiresAt * 1000
        ).toISOString(),
        excludeAnalytics: true,
        excludeBilling: true,
        storageState: cookiesToStorageState(
          minted.origin,
          minted.cookies,
          options.now()
        ),
      };
    }
    await writeCachedSession(cacheKey, entry);
    cached = false;
  }

  await writePrivateFile(
    outPath,
    `${JSON.stringify(entry.storageState, null, 2)}\n`
  );

  const summary = {
    product: 'meet',
    mode: entry.mode,
    ...(entry.role ? { role: entry.role } : {}),
    runId: entry.runId,
    ...(entry.userId ? { userId: entry.userId, email: entry.email } : {}),
    ...(entry.workspaceId ? { workspaceId: entry.workspaceId } : {}),
    ...(entry.adminGrantId
      ? {
          adminGrantId: entry.adminGrantId,
          adminGrantExpiresAt: entry.adminGrantExpiresAt,
        }
      : {}),
    ...(entry.sessionId
      ? {
          sessionId: entry.sessionId,
          meetingId: entry.meetingId,
          guestId: entry.guestId,
          displayName: entry.displayName,
          turnstileVerified: entry.turnstileVerified,
        }
      : {}),
    qaTag: entry.qaTag,
    excludeAnalytics: entry.excludeAnalytics,
    excludeBilling: entry.excludeBilling,
    origin: entry.origin,
    expiresAt: entry.expiresAt,
    ...(entry.accessTokenExpiresAt
      ? { accessTokenExpiresAt: entry.accessTokenExpiresAt }
      : {}),
    cached,
    path: outPath,
    cleanupCommand:
      entry.mode === 'guest-verified'
        ? `ttr qa cleanup --product meet --run ${entry.runId}`
        : `ttr qa cleanup --product meet --run ${entry.runId}`,
  };

  const execCommand = getFlag(flags, 'exec');
  if (execCommand) {
    const runner = options.execCommand ?? defaultExecCommand;
    try {
      const exitCode = await runner(execCommand, {
        TUTURUUU_QA_SESSION_FILE: outPath,
        TUTURUUU_QA_RUN_ID: entry.runId,
        TUTURUUU_QA_TAG: entry.qaTag,
        ...(entry.meetingId ? { TUTURUUU_QA_MEETING_ID: entry.meetingId } : {}),
        ...(entry.sessionId ? { TUTURUUU_QA_SESSION_ID: entry.sessionId } : {}),
        ...(entry.userId ? { TUTURUUU_QA_USER_ID: entry.userId } : {}),
      });
      if (exitCode !== 0) process.exitCode = exitCode;
    } finally {
      await teardownMeetQaSession(options, entry, outPath, cacheKey);
    }
    const afterExec = { ...summary, cleanedUp: true };
    options.write(
      options.json
        ? `${JSON.stringify(afterExec, null, 2)}\n`
        : `Executed command and cleaned up Meet QA session ${entry.qaTag}.\n`
    );
    return afterExec;
  }

  options.write(
    options.json
      ? `${JSON.stringify(summary, null, 2)}\n`
      : `Wrote ${entry.mode} Meet QA session (${entry.qaTag}${cached ? ', cached' : ''}) to ${outPath} (0600). Expires ${entry.expiresAt}.\n`
  );
  return summary;
}

export async function runMeetQaCleanup(
  options: Pick<
    MeetQaCommandOptions,
    'client' | 'meetGuestClient' | 'flags' | 'json' | 'write' | 'now'
  >
) {
  const runId = getFlag(options.flags, 'run');
  if (runId && !RUN_ID.test(runId)) throw new Error('Invalid --run ID.');
  const meetingId = getFlag(options.flags, 'meeting');
  if (meetingId && !UUID.test(meetingId)) {
    throw new Error('Invalid --meeting UUID.');
  }
  const sessionId = getFlag(options.flags, 'session');
  if (sessionId && !UUID.test(sessionId)) {
    throw new Error('Invalid --session UUID.');
  }

  const cached = await listCachedMeetSessions();
  const baseUrl = options.client.getClientOptions?.().baseUrl;
  const originOverride = getFlag(options.flags, 'origin');
  let revokedGuests = 0;

  if (meetingId) {
    const origin = resolveMeetOrigin(baseUrl, originOverride);
    const guestClient = createMeetGuestClient(
      options as MeetQaCommandOptions,
      origin
    );
    const res = await guestClient.revokeGuestSession(meetingId.toLowerCase(), {
      ...(sessionId ? { sessionId: sessionId.toLowerCase() } : {}),
      ...(runId ? { runId } : {}),
      ...(!sessionId && !runId ? { expiredOnly: true } : {}),
    });
    revokedGuests += res.revokedCount;
  }

  let removedCacheFiles = 0;
  for (const item of cached) {
    const { entry, file } = item;
    const matchesRun = !runId || entry.runId === runId;
    const matchesMeeting =
      !meetingId || entry.meetingId === meetingId.toLowerCase();
    const matchesSession =
      !sessionId || entry.sessionId === sessionId.toLowerCase();
    const expired = Date.parse(entry.expiresAt) <= options.now();
    const shouldTarget =
      runId || meetingId || sessionId
        ? matchesRun && matchesMeeting && matchesSession
        : expired;
    if (!shouldTarget) continue;

    if (
      entry.mode === 'guest-verified' &&
      entry.meetingId &&
      entry.sessionId &&
      !meetingId
    ) {
      const guestClient = createMeetGuestClient(
        options as MeetQaCommandOptions,
        entry.origin
      );
      const res = await guestClient
        .revokeGuestSession(entry.meetingId, { sessionId: entry.sessionId })
        .catch(() => ({ ok: true as const, revokedIds: [], revokedCount: 0 }));
      revokedGuests += res.revokedCount;
    }
    await rm(file, { force: true }).catch(() => undefined);
    removedCacheFiles += 1;
  }

  const { report: usersResult } = await cleanupQaRun(options.client, runId);
  const revokedAdminGrants = usersResult.revokedAdminGrants ?? 0;
  const summary = {
    product: 'meet',
    revokedGuestSessions: revokedGuests,
    revokedAdminGrants,
    removedCacheFiles,
    workspaceDeleted: usersResult.workspaceDeleted,
    users: usersResult,
  };
  options.write(
    options.json
      ? `${JSON.stringify(summary, null, 2)}\n`
      : `Meet QA cleanup complete: revoked ${revokedGuests} guest session(s), ${revokedAdminGrants} workspace admin grant(s), removed ${removedCacheFiles} cache file(s), deleted ${usersResult.deleted.length} QA user(s), ${describeRunWorkspace(usersResult)}.\n`
  );
  return summary;
}
