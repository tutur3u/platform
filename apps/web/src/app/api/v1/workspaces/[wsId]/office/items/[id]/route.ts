import { officeItemRoute } from '@/lib/office/http';
import { officeBody, updateInput } from '@/lib/office/input';
import {
  archiveOfficeItem,
  getOfficeItem,
  updateOfficeItem,
} from '@/lib/office/items';

export const GET = officeItemRoute('canRead', getOfficeItem, {
  includeContent: true,
});

export const PATCH = officeItemRoute('canEdit', async (context) =>
  updateOfficeItem(context, await officeBody(updateInput, context.req))
);

export const DELETE = officeItemRoute('canEdit', archiveOfficeItem);
