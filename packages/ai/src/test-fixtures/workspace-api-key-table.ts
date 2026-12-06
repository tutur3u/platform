/**
 * In-memory `workspace_api_keys` table that evaluates the PostgREST filters a
 * key lookup sends (`eq`, and `or` with `is.null`, `gt`, `gte`, `lt`, `lte`)
 * against a fixed database clock, so tests exercise the real filter text.
 * Operands follow Postgres input rules (`now` is the database clock). An `or`
 * operand containing `(` or `)` is answered with a PGRST100 parse error, as a
 * PostgREST parser that requires the whole group to parse would return.
 */
export type ApiKeyRow = {
  id: string;
  ws_id: string;
  created_by: string | null;
  scopes: string[];
  key_hash: string | null;
  expires_at: string | null;
};

export const DB_NOW = '2026-12-06T02:00:00.000Z';
const DB_NOW_MS = Date.parse(DB_NOW);

function toMs(value: string) {
  if (value === 'now') return DB_NOW_MS;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) throw new Error(`Unparseable timestamp: ${value}`);
  return ms;
}

const PARSE_ERROR = {
  data: null,
  error: { code: 'PGRST100', message: 'synthetic strict parse failure' },
};

function matchesTerm(row: ApiKeyRow, term: string) {
  const [column, op, ...rest] = term.split('.');
  const value = rest.join('.');
  const cell = row[column as keyof ApiKeyRow] as string | null;
  if (op === 'is' && value === 'null') return cell === null;
  if (cell === null || typeof cell !== 'string') return false;
  const left = Date.parse(cell);
  const right = toMs(value);
  if (op === 'gt') return left > right;
  if (op === 'gte') return left >= right;
  if (op === 'lt') return left < right;
  if (op === 'lte') return left <= right;
  throw new Error(`Unsupported filter term: ${term}`);
}

export function createApiKeyTable(
  rows: ApiKeyRow[],
  otherTables: Record<string, () => unknown> = {}
) {
  const orFilters: string[] = [];

  function query(filtered: ApiKeyRow[]) {
    const builder = {
      select: () => builder,
      eq: (column: keyof ApiKeyRow, value: unknown) =>
        query(filtered.filter((row) => row[column] === value)),
      or: (expression: string) => {
        orFilters.push(expression);
        if (/[()]/.test(expression)) {
          return { single: async () => PARSE_ERROR };
        }
        return query(
          filtered.filter((row) =>
            expression.split(',').some((term) => matchesTerm(row, term))
          )
        );
      },
      single: async () =>
        filtered.length === 1
          ? { data: { ...filtered[0] }, error: null }
          : {
              data: null,
              error: { code: 'PGRST116', message: 'synthetic no rows' },
            },
    };
    return builder;
  }

  return {
    orFilters,
    from: (table: string) => {
      if (table === 'workspace_api_keys') return query(rows);
      const other = otherTables[table];
      if (!other) throw new Error(`Unexpected table: ${table}`);
      return other();
    },
  };
}
