import { vi } from 'vitest';

interface FinanceTables {
  /** Ids of the rows each delete reached. */
  deleted: unknown[][];
  rows: Record<string, Record<string, unknown>[]>;
  /** Table name of each write. */
  writes: string[];
}

/** A database client over `state.rows` that records writes. */
export function createFinanceQuery(state: FinanceTables, insertedId: string) {
  return (table: string) => {
    let rows = state.rows[table] ?? [];
    let columns = '*';
    let deleting = false;
    const result = () => ({
      data: rows.map((row) =>
        columns === '*'
          ? row
          : Object.fromEntries(
              Object.entries(row).filter(([key]) =>
                columns.split(/,\s*/).includes(key)
              )
            )
      ),
      error: null,
    });
    const q = {
      select: vi.fn((value = '*') => {
        columns = value;
        return q;
      }),
      eq: vi.fn((key: string, value: unknown) => {
        rows = rows.filter((row) => row[key] === value);
        return q;
      }),
      in: vi.fn((key: string, values: unknown[]) => {
        rows = rows.filter((row) => values.includes(row[key]));
        return q;
      }),
      not: vi.fn((key: string) => {
        rows = rows.filter((row) => (row[key] ?? null) !== null);
        return q;
      }),
      or: vi.fn((filters: string) => {
        const pairs = filters.split(',').map((filter) => filter.split('.eq.'));
        rows = rows.filter((row) =>
          pairs.some(([key, value]) => key && row[key] === value)
        );
        return q;
      }),
      order: vi.fn(() => q),
      limit: vi.fn(() => q),
      delete: vi.fn(() => {
        deleting = true;
        state.writes.push(table);
        return q;
      }),
      insert: vi.fn(() => {
        state.writes.push(table);
        return q;
      }),
      upsert: vi.fn(() => {
        state.writes.push(table);
        return q;
      }),
      update: vi.fn(() => {
        state.writes.push(table);
        return q;
      }),
      single: vi.fn(async () => ({
        data: result().data[0] ?? { id: insertedId },
        error: null,
      })),
      maybeSingle: vi.fn(async () => ({
        data: result().data[0] ?? null,
        error: null,
      })),
    };
    Object.defineProperty(q, 'then', {
      value: (resolve: (value: ReturnType<typeof result>) => unknown) => {
        if (deleting) state.deleted.push(rows.map((row) => row.id));
        return Promise.resolve(result()).then(resolve);
      },
    });
    return q;
  };
}
