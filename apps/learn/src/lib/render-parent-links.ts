import { safeErrorFields } from '@tuturuuu/utils/log-safety';
import type { ParentPendingLinksState } from '@/components/parent-pending-links';
import { readParentPendingLinks } from '@/lib/parent-pending-links';

/** Loads pending links for a parent authenticated by the page. */
export async function loadParentPendingLinks(
  parentUserId: string
): Promise<ParentPendingLinksState> {
  try {
    const links = await readParentPendingLinks(parentUserId);
    return links.length > 0 ? { kind: 'ready', links } : { kind: 'empty' };
  } catch (error) {
    console.error(
      'Failed to load pending parent links:',
      safeErrorFields(error)
    );
    return { kind: 'error' };
  }
}
