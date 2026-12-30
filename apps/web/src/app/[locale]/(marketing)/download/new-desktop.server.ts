import 'server-only';
import { readBoundedResponseBytes } from '@tuturuuu/utils/read-bounded-response';
import { cacheLife } from 'next/cache';
import {
  limitsIn,
  limitsOf,
  NEW_DESKTOP,
  NEWEST,
  NEWEST_DOWNLOADS,
  type NewDesktopPackage,
  type NewDesktopSystem,
  parseNewest,
} from './new-desktop';

type Newest =
  | (NonNullable<ReturnType<typeof parseNewest>> &
      Partial<Pick<NewDesktopPackage, 'limits'>>)
  | null;

// How long the last answer stays usable while newer reads fail. This is also
// how long a cached answer lives.
const KEEP_MS = 60 * 60 * 1000;

// The newest answer this server instance has read for each system.
const lastRead = new Map<NewDesktopSystem, { app: Newest; readAt: number }>();

async function readNewest(system: NewDesktopSystem): Promise<Newest> {
  const { list } = NEWEST[system];
  const signal = AbortSignal.timeout(3000);
  const response = await fetch(`${NEWEST_DOWNLOADS}${list}`, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'Tuturuuu-Desktop-Downloads',
    },
    redirect: 'manual',
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    // A system without a list is not offered. The list for Apple silicon is
    // always served, so without it something is wrong.
    if (response.status === 404 && system !== 'macos') return null;
    throw new Error(`${list} answered ${response.status}`);
  }
  const bytes = await readBoundedResponseBytes({
    response,
    signal,
    maxBytes: 16 * 1024,
  });
  const latest: unknown = JSON.parse(new TextDecoder().decode(bytes));
  const app = parseNewest(system, latest);
  const item = NEW_DESKTOP[system];
  return app && item && 'named' in item
    ? { ...app, limits: limitsIn(item, latest) }
    : app;
}

// A failed read keeps the last answer, so the page does not go back and forth
// between two apps. It is retried after 30 seconds.
async function newest(system: NewDesktopSystem): Promise<Newest> {
  'use cache';
  try {
    const app = await readNewest(system);
    lastRead.set(system, { app, readAt: Date.now() });
    cacheLife({ stale: 60, revalidate: 60, expire: 3600 });
    return app;
  } catch (error) {
    console.warn('The newest desktop app could not be read', error);
    cacheLife({ stale: 30, revalidate: 30, expire: 60 });
    const last = lastRead.get(system);
    return last && Date.now() - last.readAt < KEEP_MS ? last.app : null;
  }
}

/**
 * The new desktop app one system offers now, or null. Each system is read on
 * its own, so none waits for another or fails with it.
 */
export async function getNewDesktop(
  system: NewDesktopSystem
): Promise<NewDesktopPackage | null> {
  const item = NEW_DESKTOP[system];
  if (!item || !('newest' in item)) return item;
  const app = await newest(system);
  if (!app) return null;
  const limits = 'named' in item ? app.limits : limitsOf(item, app.version);
  return limits ? { ...app, limits } : null;
}
