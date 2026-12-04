import type { DocsListItem } from '../../../../apps/web/src/app/[locale]/(dashboard)/[wsId]/documents/list/queries';
import { documents as teamDocuments } from '../docs-home/data';

// QA-style fixture data only. In a personal workspace every doc is the
// viewer's own, so the shared QA docs are re-owned by one QA owner.
const owner = { user_id: 'qa-owner', full_name: 'QA Owner' };

export const documents: DocsListItem[] = teamDocuments.map((doc) => ({
  ...doc,
  owner,
  owner_is_viewer: true,
}));
