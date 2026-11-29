import { officeItemRoute } from '@/lib/office/http';
import { memberIdentity, memberInput, officeBody } from '@/lib/office/input';
import {
  deleteOfficeMember,
  listOfficeMembers,
  putOfficeMember,
} from '@/lib/office/members';

export const GET = officeItemRoute('canManage', ({ item }) =>
  listOfficeMembers(item.id)
);

export const PUT = officeItemRoute('canManage', async ({ item, req }) =>
  putOfficeMember(item.id, await officeBody(memberInput, req))
);

export const DELETE = officeItemRoute('canManage', async ({ item, req }) => {
  const { user_id } = await officeBody(memberIdentity, req);
  return deleteOfficeMember(item.id, user_id);
});
