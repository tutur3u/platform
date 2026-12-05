/**
 * The smallest Postgres client surface the on-prem adapters need. A
 * composition root wraps its driver (node-postgres, postgres.js, PGlite) in
 * this shape; the adapters never open connections or read credentials.
 * `transaction` must run `work` on one connection inside BEGIN/COMMIT and roll
 * back when it throws. A `query` without parameters must accept several
 * statements (the simple query protocol), which the migration runner uses.
 */
export interface SqlClient {
  query<Row = Record<string, unknown>>(
    text: string,
    params?: readonly unknown[]
  ): Promise<{ rows: Row[] }>;
  transaction<T>(work: (tx: SqlClient) => Promise<T>): Promise<T>;
}

export class OnPremStorageUnavailable extends Error {
  constructor() {
    super('Research storage is unavailable');
  }
}

/** undefined_table, undefined_column and invalid_schema_name. */
const missingSchemaCodes = new Set(['42P01', '42703', '3F000']);

export function isMissingSchema(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    missingSchemaCodes.has(String((error as { code: unknown }).code))
  );
}

export async function withSchema<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (isMissingSchema(error)) throw new OnPremStorageUnavailable();
    throw error;
  }
}

/** Schema that holds the control tables (projects, policies, audit, fences, runs, queue). */
export const controlSchema = 'research_control';

/** Per-project shard schemas, the on-prem counterpart of one D1 per project. */
export const shardSchemaPattern = /^research_shard_[a-z0-9_]{1,32}$/;

/** Quotes a shard schema name after checking it against the shard pattern. */
export function shardSchema(name: unknown): string {
  if (typeof name !== 'string' || !shardSchemaPattern.test(name))
    throw new OnPremStorageUnavailable();
  return `"${name}"`;
}

/** Postgres returns int8 as a string or bigint depending on the driver. */
export function numeric(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) throw new TypeError('Expected a number');
  return number;
}

/** jsonb arrives parsed from most drivers and as text from some. */
export function jsonBody<T>(value: unknown): T {
  return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}
