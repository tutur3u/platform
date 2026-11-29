import { officeItemRoute } from '@/lib/office/http';
import { officeInput, revisionParam } from '@/lib/office/input';
import { listOfficeRevisions } from '@/lib/office/revisions';

export const GET = officeItemRoute(
  'canEdit',
  ({ item, query }) =>
    listOfficeRevisions(
      item.id,
      officeInput(revisionParam.optional(), query.get('cursor') ?? undefined)
    ),
  { history: true }
);
