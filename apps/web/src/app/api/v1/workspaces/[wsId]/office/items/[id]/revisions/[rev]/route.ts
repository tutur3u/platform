import { officeItemRoute } from '@/lib/office/http';
import { revisionParam } from '@/lib/office/input';
import { notFound } from '@/lib/office/response';
import { getOfficeRevision } from '@/lib/office/revisions';

export const GET = officeItemRoute<{ wsId: string; id: string; rev: string }>(
  'canEdit',
  ({ item }, { rev }) => {
    const revision = revisionParam.safeParse(rev);
    if (!revision.success) notFound();
    return getOfficeRevision(item.id, revision.data);
  },
  { history: true }
);
