import { officeItemRoute } from '@/lib/office/http';
import { officeBody, saveInput } from '@/lib/office/input';
import { MAX_OFFICE_CONTENT_REQUEST_BYTES } from '@/lib/office/limits';
import { saveOfficeContent } from '@/lib/office/revisions';

export const PUT = officeItemRoute('canEdit', async (context) =>
  saveOfficeContent(
    context,
    await officeBody(saveInput, context.req, MAX_OFFICE_CONTENT_REQUEST_BYTES)
  )
);
