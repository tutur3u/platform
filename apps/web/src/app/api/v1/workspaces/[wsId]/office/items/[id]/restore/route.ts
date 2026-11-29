import { officeItemRoute } from '@/lib/office/http';
import { officeBody, restoreInput } from '@/lib/office/input';
import { saveOfficeContent } from '@/lib/office/revisions';

export const POST = officeItemRoute(
  'canEdit',
  async (context) =>
    saveOfficeContent(context, await officeBody(restoreInput, context.req)),
  { history: true }
);
