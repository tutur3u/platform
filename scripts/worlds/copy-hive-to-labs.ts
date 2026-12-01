import { parseArgs } from 'node:util';
import { COPY_TABLES, type CopyTable } from './copy-hive-to-labs-tables.ts';

type Row = Record<string, unknown>;
type Parameter = string | number | null;

export interface SqlReader {
  query(sql: string, parameters?: Parameter[]): Promise<readonly Row[]>;
}

export interface SqlExecutor extends SqlReader {
  transaction<T>(work: (sql: SqlReader) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

interface Options {
  readonly databaseUrl: string;
  readonly execute?: boolean;
  readonly confirmIrisAck?: string;
  readonly targetEnv?: 'local' | 'prod';
  readonly allowProdCopy?: boolean;
  readonly batchSize?: number;
  readonly maxBatchesPerRun?: number;
}

const CURSORS = 'private.worlds_labs_migration_cursors';

function bounded(value: number | undefined, fallback: number, maximum: number) {
  const size = value ?? fallback;
  if (!Number.isFinite(size)) throw new Error('Invalid batch limit');
  return Math.min(maximum, Math.max(1, Math.trunc(size)));
}

function validate(options: Options) {
  if (
    options.execute &&
    !/^[A-Za-z0-9._:-]{6,128}(?![\s\S])/.test(options.confirmIrisAck ?? '')
  ) {
    throw new Error(
      'Execute requires --confirm-iris-ack with a valid acknowledgement ID'
    );
  }

  const url = URL.parse(options.databaseUrl);
  if (
    !url ||
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.hostname ||
    !url.pathname.slice(1) ||
    url.hash ||
    [...url.searchParams.keys()].some((key) => key !== 'sslmode')
  ) {
    throw new Error(
      'Expected a PostgreSQL URL with an explicit host and database'
    );
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(
    url.hostname.toLowerCase()
  );
  if (
    options.execute &&
    (options.targetEnv === 'prod' || !local) &&
    !options.allowProdCopy
  ) {
    throw new Error(
      'Execute against prod or a non-local host requires --allow-prod-copy'
    );
  }

  return {
    databaseUrl: url.href,
    batchSize: bounded(options.batchSize, 250, 500),
    maxBatches: bounded(options.maxBatchesPerRun, 100, 1000),
  };
}

function textValue(value: unknown): string | null {
  if (value === null || typeof value === 'string') return value;
  throw new Error('Unexpected SQL value');
}

function count(value: unknown) {
  const result = Number(textValue(value));
  if (value === null || !Number.isSafeInteger(result) || result < 0) {
    throw new Error('Invalid SQL count');
  }
  return result;
}

async function copyBatch(sql: SqlReader, table: CopyTable, batchSize: number) {
  await sql.query('SELECT pg_advisory_xact_lock(hashtext($1)::bigint)', [
    table.target,
  ]);
  const [checkpoint] = await sql.query(
    `SELECT last_copied_key #>> '{}' AS cursor_key, completed_at IS NOT NULL AS completed
     FROM ${CURSORS} WHERE source_table = $1`,
    [table.source]
  );
  if (checkpoint?.completed === true) return { done: true, read: 0, copied: 0 };

  const columns = Object.entries(table.columns);
  const cursor = checkpoint ? textValue(checkpoint.cursor_key) : null;
  const rows = await sql.query(
    `SELECT ${columns.map(([name]) => `${name}::text AS ${name}`).join(', ')}
     FROM public.${table.source}
     ${cursor === null ? '' : `WHERE ${table.key} > $2::uuid`}
     ORDER BY ${table.source}.${table.key} LIMIT $1::integer`,
    cursor === null ? [batchSize] : [batchSize, cursor]
  );

  let copied = 0;
  if (rows.length > 0) {
    const parameters: Parameter[] = [];
    const values = rows.map((row) => {
      const fields = columns.map(([name, type]) => {
        parameters.push(textValue(row[name]));
        return `$${parameters.length}::text::${type}`;
      });
      return `(${fields.join(', ')})`;
    });
    const inserted = await sql.query(
      `INSERT INTO private.${table.target} (${columns.map(([name]) => name).join(', ')})
       VALUES ${values.join(', ')}
       ON CONFLICT (${table.key}) DO NOTHING RETURNING 1`,
      parameters
    );
    copied = inserted.length;
  }

  const lastRow = rows.at(-1);
  const nextCursor = lastRow ? textValue(lastRow[table.key]) : cursor;
  const done = rows.length < batchSize;
  await sql.query(
    `INSERT INTO ${CURSORS} (source_table, last_copied_key, rows_copied, completed_at)
     VALUES ($1, to_jsonb($2::text), $3::bigint, CASE WHEN $4::integer = 1 THEN now() END)
     ON CONFLICT (source_table) DO UPDATE SET
       last_copied_key = EXCLUDED.last_copied_key,
       rows_copied = ${CURSORS}.rows_copied + EXCLUDED.rows_copied,
       completed_at = EXCLUDED.completed_at,
       updated_at = now()`,
    [table.source, nextCursor, copied, Number(done)]
  );
  return { done, read: rows.length, copied };
}

export async function runHiveCopy(
  options: Options,
  connect: (url: string) => Promise<SqlExecutor>
) {
  const { databaseUrl, batchSize, maxBatches } = validate(options);
  const sql = await connect(databaseUrl);
  try {
    const progress = new Map<
      string,
      { copiedRows: number; skippedRows: number }
    >();
    let batches = 0;
    let paused = false;
    if (options.execute) {
      for (const table of COPY_TABLES) {
        const totals = { copiedRows: 0, skippedRows: 0 };
        progress.set(table.source, totals);
        while (batches < maxBatches) {
          const result = await sql.transaction((tx) =>
            copyBatch(tx, table, batchSize)
          );
          if (result.read > 0) batches++;
          totals.copiedRows += result.copied;
          totals.skippedRows += result.read - result.copied;
          if (result.done) break;
        }
        if (batches === maxBatches) {
          paused = true;
          break;
        }
      }
    }

    const tables = [];
    for (const { source, target, key } of COPY_TABLES) {
      const [counts] = await sql.query(
        `SELECT
           (SELECT COUNT(*) FROM public.${source})::text AS source_count,
           (SELECT COUNT(*) FROM private.${target})::text AS target_count,
           (SELECT COUNT(*) FROM public.${source} AS s
             WHERE NOT EXISTS (SELECT 1 FROM private.${target} AS t
               WHERE t.${key} = s.${key}))::text AS missing_count`
      );
      const sourceCount = count(counts?.source_count);
      const targetCount = count(counts?.target_count);
      tables.push({
        source,
        target,
        sourceCount,
        targetCount,
        plannedBatches: Math.ceil(sourceCount / batchSize),
        ...(progress.get(source) ?? { copiedRows: 0, skippedRows: 0 }),
        parityOk:
          sourceCount === targetCount && count(counts?.missing_count) === 0,
      });
    }
    return {
      mode: options.execute ? 'execute' : 'dry-run',
      status: paused ? 'paused_at_batch_limit' : 'completed',
      batches,
      tables,
      rollbackNote:
        'Source tables are untouched. Committed target rows and checkpoints remain available for resume.',
    };
  } finally {
    await sql.close();
  }
}

export function parseCopyArgs(args: string[], databaseUrl: string): Options {
  const { values } = parseArgs({
    args,
    options: {
      execute: { type: 'boolean' },
      'confirm-iris-ack': { type: 'string' },
      'target-env': { type: 'string' },
      'allow-prod-copy': { type: 'boolean' },
      'batch-size': { type: 'string' },
      'max-batches-per-run': { type: 'string' },
    },
  });
  const targetEnv = values['target-env'] ?? 'local';
  if (targetEnv !== 'local' && targetEnv !== 'prod')
    throw new Error('Invalid target environment');

  return {
    databaseUrl,
    execute: values.execute ?? false,
    confirmIrisAck: values['confirm-iris-ack'] ?? '',
    targetEnv,
    allowProdCopy: values['allow-prod-copy'] ?? false,
    ...(values['batch-size'] === undefined
      ? {}
      : { batchSize: Number(values['batch-size']) }),
    ...(values['max-batches-per-run'] === undefined
      ? {}
      : {
          maxBatchesPerRun: Number(values['max-batches-per-run']),
        }),
  };
}

async function connectPostgres(url: string): Promise<SqlExecutor> {
  const { SQL } = await import('bun');
  const client = new SQL({ url, max: 1 });
  return {
    query: async (sql, parameters) => client.unsafe<Row[]>(sql, parameters),
    transaction: async (work) =>
      client.begin((tx) =>
        work({
          query: async (sql, parameters) => tx.unsafe<Row[]>(sql, parameters),
        })
      ),
    close: async () => client.close(),
  };
}

if (import.meta.main) {
  try {
    const options = parseCopyArgs(
      process.argv.slice(2),
      process.env.DATABASE_URL ?? ''
    );
    const summary = await runHiveCopy(options, connectPostgres);
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    if (summary.status === 'paused_at_batch_limit') process.exitCode = 2;
    else if (summary.tables.some((table) => !table.parityOk))
      process.exitCode = 1;
  } catch {
    process.stderr.write(
      'Hive copy failed. Check DATABASE_URL, CLI fences, permissions, and schema compatibility.\n'
    );
    process.exitCode = 1;
  }
}
