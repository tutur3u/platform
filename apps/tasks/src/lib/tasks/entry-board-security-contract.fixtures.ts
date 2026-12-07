// Fixtures for entry-board-security-contract.test.ts.

export interface BoardRecord {
  id: string;
  ws_id: string;
  name: string;
  icon: string | null;
  creator_id: string | null;
  archived_at: string | null;
  deleted_at: string | null;
}

export function createInMemoryAdminDb() {
  const boards: BoardRecord[] = [];
  const lists: Array<{
    id: string;
    board_id: string;
    name: string;
    deleted: boolean;
  }> = [];
  let boardUpsertCalls = 0;
  let listUpdateCalls = 0;

  const client = {
    from(table: string) {
      if (table === 'workspace_boards') {
        return {
          upsert(
            row: Partial<BoardRecord> & { id: string; ws_id: string },
            options?: { onConflict?: string; ignoreDuplicates?: boolean }
          ) {
            boardUpsertCalls += 1;
            return {
              select: async () => {
                // Yield a microtask so concurrent callers genuinely interleave.
                await Promise.resolve();
                const exists = boards.find((b) => b.id === row.id);
                if (exists && options?.ignoreDuplicates) {
                  return { data: [], error: null };
                }
                const created: BoardRecord = {
                  id: row.id,
                  ws_id: row.ws_id,
                  name: row.name ?? 'Untitled Board',
                  icon: row.icon ?? null,
                  creator_id: row.creator_id ?? null,
                  archived_at: null,
                  deleted_at: null,
                };
                boards.push(created);
                lists.push(
                  {
                    id: `${created.id}-1`,
                    board_id: created.id,
                    name: 'To Do',
                    deleted: false,
                  },
                  {
                    id: `${created.id}-2`,
                    board_id: created.id,
                    name: 'In Progress',
                    deleted: false,
                  },
                  {
                    id: `${created.id}-3`,
                    board_id: created.id,
                    name: 'Done',
                    deleted: false,
                  },
                  {
                    id: `${created.id}-4`,
                    board_id: created.id,
                    name: 'Closed',
                    deleted: false,
                  }
                );
                return { data: [created], error: null };
              },
            };
          },
          select() {
            const filters: Record<string, string> = {};
            const chain = {
              eq(col: string, val: string) {
                filters[col] = val;
                return chain;
              },
              maybeSingle: async () => {
                const match =
                  boards.find(
                    (b) =>
                      (!filters.id || b.id === filters.id) &&
                      (!filters.ws_id || b.ws_id === filters.ws_id)
                  ) ?? null;
                return { data: match, error: null };
              },
            };
            return chain;
          },
        };
      }
      if (table === 'task_lists') {
        return {
          select() {
            const filters: Record<string, unknown> = {};
            const chain = {
              eq(col: string, val: unknown) {
                filters[col] = val;
                if (col === 'deleted') {
                  return Promise.resolve({
                    data: lists.filter(
                      (l) =>
                        l.board_id === filters.board_id &&
                        l.deleted === filters.deleted
                    ),
                    error: null,
                  });
                }
                return chain;
              },
            };
            return chain;
          },
          update(payload: { name: string }) {
            listUpdateCalls += 1;
            return {
              eq(_col1: string, id: string) {
                return {
                  eq: async (_col2: string, boardId: string) => {
                    const target = lists.find(
                      (l) => l.id === id && l.board_id === boardId
                    );
                    if (target) target.name = payload.name;
                    return { error: null };
                  },
                };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  return {
    boards,
    lists,
    client,
    getBoardUpsertCalls: () => boardUpsertCalls,
    getListUpdateCalls: () => listUpdateCalls,
  };
}

/** Admin client whose identity provider is unreachable. Every property access
 * and every call anywhere on the client is recorded by path, and every call
 * throws, so a test can assert exactly which admin operations ran. Nothing a
 * caller reaches for (tables, rpc, storage, auth.admin, schema, functions) can
 * fail silently without leaving a record. */
export function createRecordingAdmin() {
  const accesses: string[] = [];
  const operations: string[] = [];

  const node = (path: string): unknown =>
    new Proxy(() => undefined, {
      // `then` and symbol keys stay undefined so awaiting the client, and
      // test-runner inspection of it, never treats it as a thenable.
      get: (_target, key) => {
        if (key === 'then' || typeof key === 'symbol') return undefined;
        const next = path ? `${path}.${key}` : key;
        accesses.push(next);
        return node(next);
      },
      apply: (_target, _this, args: unknown[]) => {
        operations.push(path);
        if (path === 'auth.getUser')
          throw new Error('identity provider unavailable');
        throw new Error(
          `Unexpected admin operation: ${path}(${JSON.stringify(args)})`
        );
      },
    });

  return { client: node(''), accesses, operations };
}
