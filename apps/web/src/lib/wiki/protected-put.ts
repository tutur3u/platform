import 'server-only';

import type {
  WikiPagePut,
  WikiPutResult,
  WikiPutStatus,
  WikiWriteProtection,
} from '@tuturuuu/wiki-core/source';
import { type WikiClient, type WikiSpaceRow, wikiDb } from './db';
import { createMissingWikiParents, saveWikiPage } from './page-save';
import {
  protectedWikiWriteDecision,
  wikiParentPaths,
  type WikiWriteTarget,
} from './write-protection';

type Space = Pick<WikiSpaceRow, 'id' | 'slug'>;

async function readTarget(db: WikiClient, spaceId: string, path: string) {
  const { data, error } = await db
    .from('wiki_pages')
    .select('id, path, title, body_md, icon, position, revision, archived_at')
    .eq('space_id', spaceId)
    .eq('path', path)
    .maybeSingle();
  if (error) {
    console.error('Wiki protected page lookup failed', error.code);
    throw new Error('Wiki protected page lookup failed');
  }
  return data ?? undefined;
}

function snapshotResult(
  path: string,
  current: WikiWriteTarget | undefined,
  status: WikiPutStatus
): WikiPutResult {
  return {
    path,
    status,
    page_id: current?.id ?? null,
    revision: current?.revision ?? null,
  };
}

async function saveAgainstTarget(
  db: WikiClient,
  space: Space,
  input: WikiPagePut,
  actorId: string,
  protection: WikiWriteProtection,
  current: WikiWriteTarget | undefined
): Promise<WikiPutResult> {
  let sourceExists = false;
  if (!current && input.base_page_id !== undefined) {
    const { data, error } = await db
      .from('wiki_pages')
      .select('id')
      .eq('space_id', space.id)
      .eq('id', input.base_page_id)
      .maybeSingle();
    if (error) {
      console.error('Wiki protected source lookup failed', error.code);
      throw new Error('Wiki protected source lookup failed');
    }
    sourceExists = data !== null;
  }
  const decision = protectedWikiWriteDecision(
    input,
    current,
    protection,
    sourceExists
  );
  if (decision === 'unchanged') {
    if (
      !protection.overwrite ||
      input.position === undefined ||
      input.position === current?.position
    )
      return snapshotResult(input.path, current, 'unchanged');
  } else if (decision !== 'created' && decision !== 'updated') {
    return {
      ...snapshotResult(input.path, current, 'conflict'),
      reason: decision,
    };
  }

  const createOnly = decision === 'created';
  const result = await saveWikiPage(
    db,
    space,
    {
      ...input,
      // Page order has no revision counter.
      position: current && !protection.overwrite ? undefined : input.position,
      base_revision: current?.revision,
    },
    actorId,
    createOnly
  );
  if (createOnly) {
    // A create-only RPC leaves an existing row untouched. Refuse that race
    // even if another writer happened to submit identical content.
    if (
      result.status === 'created' ||
      (result.status === 'parent_missing' && result.page_id === null)
    )
      return result;
    return { ...result, status: 'conflict', reason: 'path_exists' };
  }
  return result.status === 'conflict'
    ? { ...result, reason: 'revision_mismatch' }
    : result;
}

export async function putProtectedWikiPage(
  space: Space,
  input: WikiPagePut,
  actorId: string,
  protection: WikiWriteProtection
): Promise<WikiPutResult> {
  const db = await wikiDb();
  const current = await readTarget(db, space.id, input.path);
  const first = await saveAgainstTarget(
    db,
    space,
    input,
    actorId,
    protection,
    current
  );
  if (first.status !== 'parent_missing' || !input.create_parents) return first;

  const ancestors = wikiParentPaths(input.path);
  if (!ancestors.length) return first;
  const blocked = await createMissingWikiParents(db, space, ancestors, actorId);
  if (blocked) return { ...first, status: blocked };

  // Check again after parent writes, retaining the original content baseline.
  const latest = await readTarget(db, space.id, input.path);
  if (!current && latest)
    return {
      ...snapshotResult(input.path, latest, 'conflict'),
      reason: 'path_exists',
    };
  if (
    current &&
    (!latest ||
      latest.id !== current.id ||
      latest.revision !== current.revision)
  )
    return {
      ...snapshotResult(input.path, latest, 'conflict'),
      reason: 'revision_mismatch',
    };
  return saveAgainstTarget(db, space, input, actorId, protection, latest);
}
