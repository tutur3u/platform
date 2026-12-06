import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

export type StoredWorkspace = {
  id: string;
  personal: boolean;
  creator_id: string | null;
};

export type StoredMember = {
  ws_id: string;
  user_id: string;
};

export interface WorkspaceAccessStore {
  workspaces: ReadonlyArray<StoredWorkspace>;
  members: ReadonlyArray<StoredMember>;
  /** A table whose reads fail, as a database error would. */
  failOn?: 'workspaces' | 'workspace_members';
}

type Row = Record<string, unknown>;

// uuid columns compare without regard to case in Postgres.
const sameValue = (stored: unknown, wanted: unknown) =>
  typeof stored === 'string' && typeof wanted === 'string'
    ? stored.toLowerCase() === wanted.toLowerCase()
    : stored === wanted;

/**
 * A stand-in for the admin client's reads of `workspaces` and
 * `workspace_members`. It applies every `eq` filter, projects the selected
 * columns, and answers `maybeSingle` the way PostgREST does: null for no row,
 * an error for more than one.
 */
export function createWorkspaceAccessClient(store: WorkspaceAccessStore) {
  const tables: Record<string, ReadonlyArray<Row>> = {
    workspaces: store.workspaces,
    workspace_members: store.members,
  };

  const client = {
    from(table: string) {
      const rows = tables[table];
      if (!rows) throw new Error(`Unexpected table: ${table}`);
      let columns: string[] = [];
      const filters: Array<[string, unknown]> = [];
      const builder = {
        select(selection: string) {
          columns = selection.split(',').map((column) => column.trim());
          return builder;
        },
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return builder;
        },
        maybeSingle() {
          if (store.failOn === table) {
            return Promise.resolve({
              data: null,
              error: { code: 'XX000', message: 'lookup failed' },
            });
          }
          const matches = rows.filter((row) =>
            filters.every(([column, value]) => sameValue(row[column], value))
          );
          if (matches.length > 1) {
            return Promise.resolve({
              data: null,
              error: { code: 'PGRST116', message: 'multiple rows returned' },
            });
          }
          const [match] = matches;
          return Promise.resolve({
            data: match
              ? Object.fromEntries(
                  columns.map((column) => [column, match[column]])
                )
              : null,
            error: null,
          });
        },
      };
      return builder;
    },
  };

  return client as unknown as TypedSupabaseClient;
}
