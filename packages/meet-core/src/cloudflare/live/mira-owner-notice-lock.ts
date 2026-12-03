import type {
  DurableObjectNamespace,
  DurableObjectStorage,
} from '@cloudflare/workers-types';

const LOCK_KEY = 'mira-owner-notice-lock';
/** A crashed holder expires so the next participant can take the section. */
const LOCK_MS = 15_000;
const REALM = Symbol.for('tuturuuu.miraOwnerNoticeLocks');

type LockRecord = { token: string; until: number };
type RealmGates = Map<string, Promise<unknown>>;

export async function acquireMiraOwnerNoticeLock(
  storage: DurableObjectStorage,
  token: string,
  now: number
): Promise<boolean> {
  return storage.transaction(async (txn) => {
    const current = await txn.get<LockRecord>(LOCK_KEY);
    if (current && current.until > now) return false;
    await txn.put<LockRecord>(LOCK_KEY, { token, until: now + LOCK_MS });
    return true;
  });
}

export async function releaseMiraOwnerNoticeLock(
  storage: DurableObjectStorage,
  token: string
): Promise<void> {
  await storage.transaction(async (txn) => {
    const current = await txn.get<LockRecord>(LOCK_KEY);
    if (current?.token === token) await txn.delete(LOCK_KEY);
  });
}

/** Internal Meet Live route. Other paths are left unread. */
export async function routeMiraOwnerNotice(
  storage: DurableObjectStorage,
  request: Request
): Promise<Response | null> {
  if (new URL(request.url).pathname !== '/mira-owner-notice') return null;
  let body: { op?: unknown; token?: unknown };
  try {
    body = (await request.json()) as { op?: unknown; token?: unknown };
  } catch {
    return new Response('Invalid notice lock', { status: 400 });
  }
  if (
    typeof body.token !== 'string' ||
    body.token.length < 8 ||
    body.token.length > 80
  )
    return new Response('Invalid notice lock', { status: 400 });
  if (body.op === 'acquire') {
    const acquired = await acquireMiraOwnerNoticeLock(
      storage,
      body.token,
      Date.now()
    );
    return Response.json({ acquired });
  }
  if (body.op === 'release') {
    await releaseMiraOwnerNoticeLock(storage, body.token);
    return Response.json({ released: true });
  }
  return new Response('Invalid notice lock', { status: 400 });
}

function realmGates(): RealmGates {
  const host = globalThis as typeof globalThis & { [REALM]?: RealmGates };
  return (host[REALM] ??= new Map());
}

/** Same-realm stand-in when this Worker has no Meet Live binding. */
export function withRealmMiraOwnerNoticeLock<T>(
  workspaceId: string,
  run: () => Promise<T>
): Promise<T> {
  const gates = realmGates();
  const previous = gates.get(workspaceId) ?? Promise.resolve();
  const result = previous.then(run, run);
  gates.set(
    workspaceId,
    result.then(
      () => undefined,
      () => undefined
    )
  );
  return result;
}

export async function withDurableMiraOwnerNoticeLock<T>(
  namespace: DurableObjectNamespace,
  workspaceId: string,
  run: () => Promise<T>
): Promise<T> {
  const stub = namespace.get(
    namespace.idFromName(`mira-owner-notice:${workspaceId}`)
  );
  const token = crypto.randomUUID();
  const deadline = Date.now() + 2_000;
  let acquired = false;
  while (!acquired) {
    const response = await stub.fetch(
      'https://meet-live.internal/mira-owner-notice',
      {
        method: 'POST',
        body: JSON.stringify({ op: 'acquire', token }),
      }
    );
    if (!response.ok) throw new Error('mira_owner_notice_lock_unavailable');
    const payload = (await response.json()) as { acquired?: boolean };
    acquired = payload.acquired === true;
    if (acquired) break;
    if (Date.now() >= deadline)
      throw new Error('mira_owner_notice_lock_unavailable');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  try {
    return await run();
  } finally {
    await stub
      .fetch('https://meet-live.internal/mira-owner-notice', {
        method: 'POST',
        body: JSON.stringify({ op: 'release', token }),
      })
      .catch(() => undefined);
  }
}
