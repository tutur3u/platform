import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { getDefaultConfigPath } from '../config';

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
  // Rehearsal has no fixed origin; operators set EDUFEST_REHEARSAL_URL.
  rehearsal: undefined,
  production: 'https://ieeai.net',
};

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
    throw new Error(`Invalid EduFest admin URL: ${value}`);
  }
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && isLoopback(url))
  )
    throw new Error('EduFest admin URLs must use HTTPS except on loopback.');
  if (url.username || url.password)
    throw new Error('EduFest admin URLs must not contain credentials.');
  return url.origin;
}

export function resolveTarget(
  flags: { target?: string; 'base-url'?: string },
  env: NodeJS.ProcessEnv = process.env
): ResolvedTarget {
  const raw = flags.target ?? env.TTR_EDUFEST_TARGET ?? 'local';
  if (!(EDUFEST_TARGETS as readonly string[]).includes(raw))
    throw new Error(
      `Unknown target "${raw}". Use one of: ${EDUFEST_TARGETS.join(', ')}.`
    );
  const name = raw as EdufestTarget;
  const override =
    flags['base-url'] ??
    (name === 'rehearsal' ? env.EDUFEST_REHEARSAL_URL : undefined) ??
    (name === 'local' ? env.EDUFEST_LOCAL_URL : undefined);
  if (name === 'production' && flags['base-url'])
    throw new Error('Production always uses https://ieeai.net.');
  const base = override ?? EDUFEST_TARGET_URLS[name];
  if (!base)
    throw new Error(
      'Set EDUFEST_REHEARSAL_URL or pass --base-url for the rehearsal target.'
    );
  const baseUrl = normalizeOrigin(base);
  if (name !== 'production' && baseUrl === EDUFEST_TARGET_URLS.production)
    throw new Error('Use --target production to reach the production admin.');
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
  user?: { email?: string | null; id: string };
}

type SessionFile = Record<string, StoredSession>;

async function readSessions(home: string): Promise<SessionFile> {
  try {
    const parsed = JSON.parse(
      await readFile(join(home, 'sessions.json'), 'utf8')
    ) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as SessionFile) : {};
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error(
      'EduFest session file is unreadable. Run ttr edufest logout.'
    );
  }
}

async function writeSessions(home: string, sessions: SessionFile) {
  await mkdir(home, { recursive: true, mode: 0o700 });
  const path = join(home, 'sessions.json');
  await writeFile(path, `${JSON.stringify(sessions, null, 2)}\n`, {
    mode: 0o600,
  });
  await chmod(path, 0o600);
}

export async function loadSession(home: string, baseUrl: string) {
  const session = (await readSessions(home))[baseUrl];
  if (!session || typeof session.token !== 'string') return undefined;
  return session;
}

export async function saveSession(home: string, session: StoredSession) {
  const sessions = await readSessions(home);
  sessions[session.baseUrl] = session;
  await writeSessions(home, sessions);
}

export async function clearSession(home: string, baseUrl?: string) {
  if (!baseUrl) {
    await rm(join(home, 'sessions.json'), { force: true });
    return;
  }
  const sessions = await readSessions(home);
  delete sessions[baseUrl];
  await writeSessions(home, sessions);
}
