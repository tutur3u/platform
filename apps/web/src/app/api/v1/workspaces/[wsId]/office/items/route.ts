import { officeWorkspaceRoute } from '@/lib/office/http';
import {
  createInput,
  listInput,
  officeBody,
  officeInput,
} from '@/lib/office/input';
import { createOfficeItem, listOfficeItems } from '@/lib/office/items';
import { MAX_OFFICE_CONTENT_REQUEST_BYTES } from '@/lib/office/limits';

export const GET = officeWorkspaceRoute((context) =>
  listOfficeItems(
    context,
    officeInput(listInput, Object.fromEntries(context.query))
  )
);

export const POST = officeWorkspaceRoute(async (context) =>
  createOfficeItem(
    context,
    await officeBody(createInput, context.req, MAX_OFFICE_CONTENT_REQUEST_BYTES)
  )
);
