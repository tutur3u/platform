import 'server-only';

import { randomBytes } from 'node:crypto';
import type {
  OfficeItemCreate,
  OfficeItemUpdate,
  OfficeKind,
} from '@tuturuuu/internal-api/office';
import { enabledOfficeKinds, serializeOfficeItem } from './access';
import { officeDb } from './db';
import {
  type OfficeItemRequest,
  requireOfficeAppKind,
  requireOfficeDestination,
  requireOfficeFlag,
  requireOfficeParent,
  type SignedOfficeRequest,
} from './http';
import { checkOfficeContentSize } from './input';
import {
  notFound,
  officeJson,
  OfficeHttpError,
  officeNoContent,
  rethrowOfficeTreeError,
} from './response';

const PAGE_SIZE = 50;

export async function listOfficeItems(
  context: SignedOfficeRequest,
  {
    kind,
    parent,
    q,
    cursor,
  }: {
    kind?: OfficeKind | undefined;
    parent?: string | undefined;
    q?: string | undefined;
    cursor?: string | undefined;
  }
) {
  requireOfficeAppKind(context, kind ?? undefined);
  if (parent && parent !== 'root') await requireOfficeParent(context, parent);

  const kinds = await enabledOfficeKinds(context.wsId, kind);
  if (kinds.length === 0) return officeJson({ items: [], next_cursor: null });
  const db = await officeDb();
  const { data, error } = await db.rpc('office_list_items', {
    p_ws_id: context.wsId,
    p_actor: context.actorId,
    p_workspace_member: context.viewer.workspaceMember,
    p_can_manage: context.viewer.canManageDocuments,
    p_kinds: kinds,
    p_filter_parent: parent !== undefined,
    p_parent_id: parent && parent !== 'root' ? parent : null,
    p_query: q || null,
    p_cursor: cursor ?? null,
  });
  if (error) throw error;
  const items = data.slice(0, PAGE_SIZE);
  return officeJson({
    items,
    next_cursor: data.length > PAGE_SIZE ? items.at(-1)?.id : null,
  });
}

export async function createOfficeItem(
  context: SignedOfficeRequest,
  input: OfficeItemCreate
) {
  requireOfficeAppKind(context, input.kind);
  const destination = await requireOfficeDestination(context, input.parent_id);
  // Folder editors may create items, but only folder managers may share one
  // outside the workspace, matching the rule for changing visibility later.
  if (
    (input.visibility === 'authenticated' || input.visibility === 'public') &&
    !destination.canManage
  ) {
    throw new OfficeHttpError('forbidden');
  }
  await requireOfficeFlag(context, input.kind);
  checkOfficeContentSize(input.content ?? null);
  const db = await officeDb();
  const { data, error } = await db
    .rpc('office_create_item', {
      p_ws_id: context.wsId,
      p_kind: input.kind,
      p_parent_id: input.parent_id ?? null,
      p_title: input.title,
      p_content: input.content ?? null,
      p_content_schema_version: input.content_schema_version ?? 1,
      p_visibility: input.visibility ?? 'workspace',
      p_actor: context.actorId,
    })
    .single();
  if (error) rethrowOfficeTreeError(error);
  if (!data) throw new Error('Office create returned no item');
  return officeJson({ item: serializeOfficeItem(data) }, 201);
}

export function getOfficeItem({
  item,
  access,
  memberAccess,
}: OfficeItemRequest) {
  if (item.content === undefined)
    throw new Error('Office item content was not loaded');
  const { created_by, updated_by, ...detail } = serializeOfficeItem({
    ...item,
    content: item.content,
  });
  return officeJson({
    item: memberAccess ? { ...detail, created_by, updated_by } : detail,
    access,
  });
}

export async function updateOfficeItem(
  context: OfficeItemRequest,
  { share_link, ...input }: OfficeItemUpdate
) {
  if (
    (input.visibility !== undefined || share_link !== undefined) &&
    !context.access.canManage
  ) {
    throw new OfficeHttpError('forbidden');
  }
  if (input.parent_id !== undefined)
    await requireOfficeDestination(context, input.parent_id);
  const visibility = input.visibility ?? context.item.visibility;
  if (share_link === true && visibility !== 'public') {
    throw new OfficeHttpError('invalid_share_link');
  }
  const db = await officeDb();
  const { data, error } = await db
    .from('office_items')
    .update({
      ...input,
      ...(share_link === true
        ? { share_token: randomBytes(32).toString('base64url') }
        : (share_link === false ||
            (input.visibility !== undefined && visibility !== 'public')) && {
            share_token: null,
          }),
      updated_at: new Date().toISOString(),
      updated_by: context.viewer.userId,
    })
    .eq('ws_id', context.wsId)
    .eq('id', context.item.id)
    .is('archived_at', null)
    .select('*')
    .maybeSingle();
  if (error) rethrowOfficeTreeError(error);
  if (!data) notFound();
  return officeJson({
    item: serializeOfficeItem(data),
    ...(context.access.canManage && { share_token: data.share_token }),
  });
}

export async function archiveOfficeItem({
  wsId,
  item,
  viewer,
}: OfficeItemRequest) {
  const db = await officeDb();
  const now = new Date().toISOString();
  const { data, error } = await db
    .from('office_items')
    .update({
      archived_at: now,
      updated_at: now,
      updated_by: viewer.userId,
      share_token: null,
    })
    .eq('ws_id', wsId)
    .eq('id', item.id)
    .is('archived_at', null)
    .select('id')
    .maybeSingle();
  if (error) rethrowOfficeTreeError(error);
  if (!data) notFound();
  return officeNoContent();
}
