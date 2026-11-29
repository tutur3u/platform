import type { OfficeContent } from '@tuturuuu/internal-api/office';
import { vi } from 'vitest';

export const wsId = 'f3000000-0000-4000-8000-000000000010';
export const sheetId = 'f3000000-0000-4000-8000-000000000011';
export const slidesId = 'f3000000-0000-4000-8000-000000000012';
export const folderId = 'f3000000-0000-4000-8000-000000000013';
export const writerA = 'f3000000-0000-4000-8000-000000000001';
export const writerB = 'f3000000-0000-4000-8000-000000000002';

export type StoredItem = {
  id: string;
  ws_id: string;
  kind: 'sheet' | 'slides' | 'folder';
  parent_id: string | null;
  title: string;
  content: OfficeContent;
  content_schema: 'sheet' | 'slides' | null;
  content_schema_version: number;
  revision: number;
  visibility: 'workspace';
  share_token: string | null;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type StoredRevision = {
  item_id: string;
  revision: number;
  title: string;
  content: OfficeContent;
  content_schema_version: number;
  is_checkpoint: boolean;
  message: string | null;
  created_by: string;
};

export function createOfficeRevisionStore() {
  const items = new Map<string, StoredItem>();
  const revisions = new Map<string, StoredRevision[]>();
  const locks = new Map<string, Promise<unknown>>();
  const rpcSpy = vi.fn();

  function withItemLock<T>(itemId: string, work: () => Promise<T>): Promise<T> {
    const previous = locks.get(itemId) ?? Promise.resolve();
    const next = previous.then(work, work);
    locks.set(itemId, next);
    return next;
  }

  function seedItem(
    id: string,
    kind: 'sheet' | 'slides' | 'folder',
    content: OfficeContent
  ) {
    const row: StoredItem = {
      id,
      ws_id: wsId,
      kind,
      parent_id: null,
      title:
        kind === 'sheet' ? 'Budget' : kind === 'slides' ? 'Deck' : 'Folder',
      content,
      content_schema: kind === 'folder' ? null : kind,
      content_schema_version: 1,
      revision: 1,
      visibility: 'workspace',
      share_token: null,
      created_by: writerA,
      updated_by: writerA,
      created_at: '2026-11-29T00:00:00Z',
      updated_at: '2026-11-29T00:00:00Z',
      archived_at: null,
    };
    items.set(id, row);
    revisions.set(
      id,
      kind === 'folder'
        ? []
        : [
            {
              item_id: id,
              revision: 1,
              title: row.title,
              content,
              content_schema_version: 1,
              is_checkpoint: true,
              message: null,
              created_by: writerA,
            },
          ]
    );
  }

  function reset() {
    items.clear();
    revisions.clear();
    locks.clear();
    rpcSpy.mockReset();
    seedItem(sheetId, 'sheet', { cells: { A1: 'initial' } });
    seedItem(slidesId, 'slides', { markdown: '# Initial' });
    seedItem(folderId, 'folder', null);
  }

  function schema() {
    const from = (table: string) => {
      const filters: Record<string, unknown> = {};
      const query = {
        select: () => query,
        eq: (col: string, val: unknown) => {
          filters[col] = val;
          return query;
        },
        is: (col: string, val: null) => query.eq(col, val),
        maybeSingle: async () => {
          if (table === 'office_item_members') {
            return { data: { role: 'editor' }, error: null };
          }
          const row = items.get(String(filters.id));
          const match =
            row &&
            row.ws_id === filters.ws_id &&
            row.archived_at === filters.archived_at
              ? { ...row }
              : null;
          return { data: match, error: null };
        },
      };
      return query;
    };

    const rpc = (fn: string, args: Record<string, unknown>) => {
      rpcSpy(fn, args);
      return {
        single: () =>
          withItemLock(String(args.p_item_id), async () => {
            await Promise.resolve();
            const item = items.get(String(args.p_item_id));
            if (
              !item ||
              item.ws_id !== args.p_ws_id ||
              item.archived_at !== null
            ) {
              return {
                data: { status: 'not_found', revision: null },
                error: null,
              };
            }
            if (item.kind === 'folder') {
              return {
                data: { status: 'invalid_kind', revision: null },
                error: null,
              };
            }
            if (item.revision !== args.p_base_revision) {
              return {
                data: { status: 'conflict', revision: item.revision },
                error: null,
              };
            }
            const history = revisions.get(item.id) ?? [];
            let nextContent = args.p_content as OfficeContent;
            let nextVersion = Number(args.p_content_schema_version);
            let checkpoint = Boolean(args.p_checkpoint);
            if (args.p_restore_revision !== undefined) {
              const snap = history.find(
                (entry) => entry.revision === args.p_restore_revision
              );
              if (!snap) {
                return {
                  data: { status: 'not_found', revision: null },
                  error: null,
                };
              }
              nextContent = snap.content;
              nextVersion = snap.content_schema_version;
              checkpoint = true;
            }
            const nextRev = item.revision + 1;
            item.content = nextContent;
            item.content_schema_version = nextVersion;
            item.revision = nextRev;
            item.updated_by = String(args.p_actor);
            history.push({
              item_id: item.id,
              revision: nextRev,
              title: item.title,
              content: nextContent,
              content_schema_version: nextVersion,
              is_checkpoint: checkpoint,
              message: (args.p_message as string | null | undefined) ?? null,
              created_by: String(args.p_actor),
            });
            return {
              data: { status: 'saved', revision: nextRev },
              error: null,
            };
          }),
      };
    };

    return { from, rpc };
  }

  return { items, revisions, rpcSpy, reset, schema };
}
