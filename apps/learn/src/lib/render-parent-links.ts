import {
  getConfiguredLearnApiBaseUrl,
  withForwardedInternalApiAuth,
} from '@tuturuuu/internal-api';
import { listTulearnParentPendingLinks } from '@tuturuuu/internal-api/tulearn';
import { runtimeAppBase } from '@tuturuuu/start-bridge/app-url';
import { headers } from 'next/headers';
import type { ParentPendingLinksState } from '@/components/parent-pending-links';

/** Loads the signed-in parent's pending links for a server render. */
export async function loadParentPendingLinks(): Promise<ParentPendingLinksState> {
  try {
    const baseUrl =
      runtimeAppBase() !== '/lms/learn'
        ? getConfiguredLearnApiBaseUrl()
        : undefined;
    const { links } = await listTulearnParentPendingLinks(
      withForwardedInternalApiAuth(await headers(), { baseUrl })
    );
    return links.length > 0 ? { kind: 'ready', links } : { kind: 'empty' };
  } catch (error) {
    console.error('Failed to load pending parent links:', error);
    return { kind: 'error' };
  }
}
