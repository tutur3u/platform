import 'server-only';
import { readBoundedResponseBytes } from '@tuturuuu/utils/read-bounded-response';
import { cacheLife } from 'next/cache';
import {
  NEW_DESKTOP,
  NEWEST_MAC_DOWNLOADS,
  type NewDesktops,
  parseNewestMac,
} from './new-desktop';

type NewestMac = ReturnType<typeof parseNewestMac>;

// How long the last answer stays usable while newer reads fail. This is also
// how long a cached answer lives.
const KEEP_MS = 60 * 60 * 1000;

// The newest answer this server instance has read.
let lastRead: { mac: NewestMac; readAt: number } | null = null;

async function readNewestMac(): Promise<NewestMac> {
  const signal = AbortSignal.timeout(3000);
  const response = await fetch(`${NEWEST_MAC_DOWNLOADS}latest.json`, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'Tuturuuu-Desktop-Downloads',
    },
    redirect: 'manual',
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`latest.json answered ${response.status}`);
  }
  const bytes = await readBoundedResponseBytes({
    response,
    signal,
    maxBytes: 16 * 1024,
  });
  return parseNewestMac(JSON.parse(new TextDecoder().decode(bytes)));
}

// A failed read keeps the last answer, so the page does not go back and forth
// between two apps. It is retried after 30 seconds.
async function newestMac(): Promise<NewestMac> {
  'use cache';
  try {
    const mac = await readNewestMac();
    lastRead = { mac, readAt: Date.now() };
    cacheLife({ stale: 60, revalidate: 60, expire: 3600 });
    return mac;
  } catch (error) {
    console.warn('The newest desktop app could not be read', error);
    cacheLife({ stale: 30, revalidate: 30, expire: 60 });
    return lastRead && Date.now() - lastRead.readAt < KEEP_MS
      ? lastRead.mac
      : null;
  }
}

/** The new desktop app for each system that offers it now. */
export async function getNewDesktops(): Promise<NewDesktops> {
  const { macos, windows, linux } = NEW_DESKTOP;
  if (!macos || !('newest' in macos)) return { macos, windows, linux };
  const mac = await newestMac();
  return { macos: mac && { ...mac, limits: macos.limits }, windows, linux };
}
