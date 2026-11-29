import 'server-only';

import type { OfficeSave } from '@tuturuuu/internal-api/office';
import { officeDb } from './db';
import { type OfficeItemRequest, requireOfficeActor } from './http';
import { checkOfficeContentSize } from './input';
import {
  notFound,
  officeJson,
  OfficeHttpError,
  rethrowOfficeTreeError,
} from './response';

type RestoreInput = { revision: number; base_revision: number };

export async function saveOfficeContent(
  context: OfficeItemRequest,
  input: OfficeSave | RestoreInput
) {
  const { actorId } = requireOfficeActor(context);
  if ('content' in input) checkOfficeContentSize(input.content);
  const db = await officeDb();
  const { data: result, error } = await db
    .rpc('office_save_item', {
      p_ws_id: context.wsId,
      p_item_id: context.item.id,
      p_base_revision: input.base_revision,
      p_actor: actorId,
      ...('revision' in input
        ? { p_restore_revision: input.revision }
        : {
            p_content: input.content,
            p_content_schema_version: input.content_schema_version,
            p_message: input.message ?? null,
            p_checkpoint: input.checkpoint ?? false,
          }),
    })
    .single();
  if (error) rethrowOfficeTreeError(error);
  if (result?.status === 'not_found') notFound();
  if (result?.status === 'invalid_kind')
    throw new OfficeHttpError('invalid_kind');
  if (!result || result.revision === null)
    throw new Error('Office save returned no revision');
  return result.status === 'conflict'
    ? officeJson({ current_revision: result.revision }, 409)
    : officeJson({ revision: result.revision });
}

export async function listOfficeRevisions(itemId: string, cursor?: number) {
  const db = await officeDb();
  const pageSize = 50;
  const query = db
    .from('office_item_revisions')
    .select(
      'item_id, revision, title, content_schema_version, message, created_by, created_at, is_checkpoint'
    )
    .eq('item_id', itemId)
    .order('revision', { ascending: false })
    .limit(pageSize + 1);
  if (cursor !== undefined) query.lt('revision', cursor);
  const { data, error } = await query;
  if (error) throw error;
  const revisions = data.slice(0, pageSize);
  return officeJson({
    revisions,
    next_cursor:
      data.length > pageSize ? String(revisions.at(-1)?.revision) : null,
  });
}

export async function getOfficeRevision(itemId: string, revision: number) {
  const db = await officeDb();
  const { data, error } = await db
    .from('office_item_revisions')
    .select('*')
    .eq('item_id', itemId)
    .eq('revision', revision)
    .maybeSingle();
  if (error) throw error;
  if (!data) notFound();
  return officeJson({ revision: data });
}
