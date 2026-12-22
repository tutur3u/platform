import 'server-only';
import { cacheLife } from 'next/cache';
import {
  type MobileStoreListings,
  resolveMobileChannels,
} from './mobile-store-listings';
import {
  getMobileVersionPolicies,
  type MobileVersionPolicies,
} from './mobile-version-policy';

export type { MobileStoreListings } from './mobile-store-listings';

// How long the last settings stay usable while newer reads fail. This is also
// how long a cached answer lives.
const KEEP_MS = 60 * 60 * 1000;

// The newest settings this server instance has read.
let lastRead: { policies: MobileVersionPolicies; readAt: number } | null = null;

// The human-set mobile version policy (root workspace config) is the source
// of truth for public store links and versions; it also drives in-app update
// prompts. While it cannot be read, the last settings read stay in use. Without
// them no version or iPhone link is guessed. A failed read is retried after 30
// seconds, and the short expiry keeps later visitors from getting its result.
export async function getMobileStoreListings(): Promise<MobileStoreListings> {
  'use cache';
  let policies: MobileVersionPolicies | null = null;
  try {
    policies = await getMobileVersionPolicies();
    lastRead = { policies, readAt: Date.now() };
    cacheLife({ stale: 300, revalidate: 300, expire: 3600 });
  } catch (error) {
    console.warn('Failed to load mobile store listings', error);
    if (lastRead && Date.now() - lastRead.readAt < KEEP_MS)
      policies = lastRead.policies;
    cacheLife({ stale: 30, revalidate: 30, expire: 60 });
  }
  return {
    ios: resolveMobileChannels('ios', {
      storeUrl: policies?.ios.storeUrl,
      effectiveVersion: policies?.ios.effectiveVersion,
    }),
    android: resolveMobileChannels('android', {
      storeUrl: policies?.android.storeUrl,
      effectiveVersion: policies?.android.effectiveVersion,
    }),
  };
}
