import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { getDefaultConfigPath } from '../config';
import {
  privateDirectory,
  readPrivateFile,
  withPrivateLock,
  writePrivateFile,
} from './private-files';

/**
 * EduFest event-day operations go through the ieeai-admin Worker, which
 * re-checks the operator's platform level and EduFest organiser grant before
 * it signs anything for the Hall. The CLI never holds the Hall bridge secret
 * and never sends the Tuturuuu platform bearer to these origins.
 */
export const EDUFEST_TARGETS = ['local', 'rehearsal', 'production'] as const;
export type EdufestTarget = (typeof EDUFEST_TARGETS)[number];

export const EDUFEST_TARGET_URLS: Record<EdufestTarget, string | undefined> = {
  local: 'http://127.0.0.1:8787',
  rehearsal: undefined,
  production: 'https://ieeai.net',
};
const APPROVED_REHEARSAL_ORIGINS: ReadonlySet<string> = new Set();

export interface ResolvedTarget {
  baseUrl: string;
  name: EdufestTarget;
}

function isLoopback(url: URL) {
  return ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
}

export function normalizeOrigin(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Invalid EduFest admin URL.');
  }
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && isLoopback(url))
  )
    throw new Error('EduFest admin URLs must use HTTPS except on loopback.');
  if (url.username || url.password)
    throw new Error('EduFest admin URLs must not contain credentials.');
  if (url.pathname !== '/' || url.search || url.hash)
    throw new Error('Pass only the EduFest admin origin.');
  return url.origin;
}

function isLocalOrigin(origin: string) {
  const url = new URL(origin);
  return url.protocol === 'http:' && isLoopback(url);
}

export function approvedLoginOrigin(value: string) {
  const origin = normalizeOrigin(value);
  if (isLocalOrigin(origin) || origin === EDUFEST_TARGET_URLS.production)
    return origin;
  if (APPROVED_REHEARSAL_ORIGINS.has(origin) && origin.startsWith('https://'))
    return origin;
  throw new Error('The EduFest admin origin is not approved for login.');
}

export function resolveTarget(
  flags: { target?: string | boolean; 'base-url'?: string | boolean },
  env: NodeJS.ProcessEnv = process.env
): ResolvedTarget {
  const raw =
    typeof flags.target === 'string'
      ? flags.target
      : (env.TTR_EDUFEST_TARGET ?? 'local');
  if (!(EDUFEST_TARGETS as readonly string[]).includes(raw))
    throw new Error(
      `Unknown target "${raw}". Use one of: ${EDUFEST_TARGETS.join(', ')}.`
    );
  const name = raw as EdufestTarget;
  if (name === 'rehearsal' && !APPROVED_REHEARSAL_ORIGINS.size)
    throw new Error('No approved rehearsal origin for EduFest.');
  if (name === 'production' && flags['base-url'] !== undefined)
    throw new Error('Production always uses https://ieeai.net.');
  const override =
    name === 'local' ? env.EDUFEST_LOCAL_URL : env.EDUFEST_REHEARSAL_URL;
  const selectedOrigin =
    typeof flags['base-url'] === 'string' ? flags['base-url'] : undefined;
  const base =
    selectedOrigin ??
    (name === 'production' ? undefined : override) ??
    EDUFEST_TARGET_URLS[name];
  if (!base) throw new Error('Select an approved EduFest rehearsal origin.');
  const baseUrl = normalizeOrigin(base);
  if (name === 'local' && !isLocalOrigin(baseUrl))
    throw new Error(
      'The local EduFest target requires an HTTP loopback origin.'
    );
  if (
    name === 'rehearsal' &&
    (!baseUrl.startsWith('https://') ||
      !APPROVED_REHEARSAL_ORIGINS.has(baseUrl))
  )
    throw new Error('The EduFest rehearsal origin is not approved.');
  return { baseUrl, name };
}

export function edufestHome(env: NodeJS.ProcessEnv = process.env) {
  return (
    env.TTR_EDUFEST_HOME?.trim() ||
    join(dirname(getDefaultConfigPath()), 'edufest')
  );
}

export interface StoredSession {
  baseUrl: string;
  expiresAt: number;
  token: string;
  revokePending?: true;
  revision?: string;
  user?: { email?: string | null; id: string };
}

type SessionFile = Record<string, StoredSession>;

async function readSessions(home: string): Promise<SessionFile> {
  if (!(await privateDirectory(home, home))) return {};
  const text = await readPrivateFile(
    join(home, 'sessions.json'),
    'EduFest session file'
  );
  if (text === undefined) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Invalid EduFest session file.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error('Invalid EduFest session file.');
  return parsed as SessionFile;
}

async function writeSessions(home: string, sessions: SessionFile) {
  await writePrivateFile(join(home, 'sessions.json'), JSON.stringify(sessions));
}

export async function loadSession(home: string, baseUrl: string) {
  const session = (await readSessions(home))[baseUrl];
  if (
    !session ||
    typeof session.token !== 'string' ||
    !Number.isFinite(session.expiresAt) ||
    session.baseUrl !== baseUrl
  )
    return undefined;
  return session;
}

function sameRevision(
  current: StoredSession | undefined,
  snapshot: StoredSession | null
) {
  return (
    current?.token === snapshot?.token &&
    current?.revision === snapshot?.revision
  );
}

export async function saveSession(
  home: string,
  session: StoredSession,
  snapshot?: StoredSession | null
) {
  await withPrivateLock(home, 'sessions.lock', async () => {
    const sessions = await readSessions(home);
    const current = sessions[session.baseUrl];
    if (current?.revokePending)
      throw new Error(
        'A revocation is pending. Run ttr edufest logout --retry before signing in.'
      );
    if (snapshot !== undefined && !sameRevision(current, snapshot))
      throw new Error(
        'The EduFest session changed while signing in. Run login again.'
      );
    sessions[session.baseUrl] = { ...session, revision: randomUUID() };
    await writeSessions(home, sessions);
  });
}

export async function markRevokePending(home: string, snapshot: StoredSession) {
  return withPrivateLock(home, 'sessions.lock', async () => {
    const sessions = await readSessions(home);
    const current = sessions[snapshot.baseUrl];
    if (!current || !sameRevision(current, snapshot))
      throw new Error('The EduFest session changed. Run logout again.');
    if (current.revokePending) return current;
    const pending: StoredSession = {
      ...current,
      revision: randomUUID(),
      revokePending: true,
    };
    sessions[snapshot.baseUrl] = pending;
    await writeSessions(home, sessions);
    return pending;
  });
}

export async function clearSession(home: string, snapshot: StoredSession) {
  await withPrivateLock(home, 'sessions.lock', async () => {
    const sessions = await readSessions(home);
    const current = sessions[snapshot.baseUrl];
    if (!current) return;
    if (!sameRevision(current, snapshot))
      throw new Error(
        'The EduFest session changed while logout was in progress.'
      );
    delete sessions[snapshot.baseUrl];
    await writeSessions(home, sessions);
  });
}
