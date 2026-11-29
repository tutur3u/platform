import 'server-only';

import type { OfficeMember } from '@tuturuuu/internal-api/office';
import { officeDb } from './db';
import { officeJson, OfficeHttpError, officeNoContent } from './response';

export async function listOfficeMembers(itemId: string) {
  const db = await officeDb();
  const { data, error } = await db
    .from('office_item_members')
    .select('user_id, role')
    .eq('item_id', itemId)
    .order('user_id');
  if (error) throw error;
  return officeJson({ members: data });
}

export async function putOfficeMember(itemId: string, member: OfficeMember) {
  const db = await officeDb();
  const { data, error } = await db
    .from('office_item_members')
    .upsert({ item_id: itemId, ...member })
    .select('user_id, role')
    .single();
  if (error?.code === '23503') throw new OfficeHttpError('invalid_member');
  if (error) throw error;
  return officeJson({ member: data });
}

export async function deleteOfficeMember(itemId: string, userId: string) {
  const db = await officeDb();
  const { error } = await db
    .from('office_item_members')
    .delete()
    .eq('item_id', itemId)
    .eq('user_id', userId);
  if (error) throw error;
  return officeNoContent();
}
