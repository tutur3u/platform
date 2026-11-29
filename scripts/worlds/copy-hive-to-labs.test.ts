import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { COPY_TABLES } from './copy-hive-to-labs-tables';
import {
  parseCopyArgs,
  runHiveCopy,
  type SqlExecutor,
} from './copy-hive-to-labs';

const local = 'postgres://localhost/worlds';
const ack = ['--execute', '--confirm-iris-ack', 'IRIS-123'];
const secret = 'private-fixture@example.invalid';
const member = COPY_TABLES.find(({ source }) => source === 'hive_members');

function mockSql() {
  const source = ['1', '2', '3'];
  const target = new Set<string>();
  const checkpoints = new Map<
    string,
    { cursor_key: string | null; completed: boolean }
  >();
  const calls: string[] = [];
  const pageStarts: unknown[] = [];
  let inTransaction = false;
  let failCheckpoint = false;

  const sql: SqlExecutor = {
    async query(statement, parameters = []) {
      calls.push(statement);
      expect(statement).not.toContain(secret);
      if (statement.includes('COUNT(*)')) {
        expect(inTransaction).toBe(false);
        const members = statement.includes('public.hive_members');
        return [
          {
            source_count: String(members ? source.length : 0),
            target_count: String(members ? target.size : 0),
            missing_count: String(
              members ? source.filter((key) => !target.has(key)).length : 0
            ),
          },
        ];
      }

      expect(inTransaction).toBe(true);
      const [first, second, , fourth] = parameters;
      if (statement.includes('pg_advisory_xact_lock')) return [];
      if (statement.includes('AS cursor_key')) {
        const checkpoint = checkpoints.get(String(first));
        return checkpoint ? [checkpoint] : [];
      }
      if (statement.startsWith('SELECT') && statement.includes('ORDER BY')) {
        if (!statement.includes('FROM public.hive_members')) return [];
        pageStarts.push(second);
        expect(member).toBeDefined();
        return source
          .filter((key) => second === undefined || key > String(second))
          .slice(0, Number(first))
          .map((key) => ({
            ...Object.fromEntries(
              Object.keys(member?.columns ?? {}).map((column) => [
                column,
                secret,
              ])
            ),
            id: key,
          }));
      }
      if (statement.startsWith('INSERT INTO private.worlds_labs_members')) {
        expect(statement).toContain('ON CONFLICT (id) DO NOTHING');
        expect(statement).toContain('VALUES ($1::text::uuid,');
        expect(parameters).toContain(secret);
        const width = Object.keys(member?.columns ?? {}).length;
        return parameters
          .filter((_, index) => index % width === 0)
          .flatMap((id) => {
            const key = String(id);
            if (target.has(key)) return [];
            target.add(key);
            return [{ inserted: 1 }];
          });
      }
      if (
        statement.startsWith(
          'INSERT INTO private.worlds_labs_migration_cursors'
        )
      ) {
        if (failCheckpoint) throw new Error('Injected checkpoint failure');
        checkpoints.set(String(first), {
          cursor_key: second === null ? null : String(second),
          completed: fourth === 1,
        });
        return [];
      }
      throw new Error('Unexpected SQL');
    },
    async transaction(work) {
      const initialTarget = [...target];
      inTransaction = true;
      try {
        return await work(sql);
      } catch (error) {
        target.clear();
        for (const key of initialTarget) target.add(key);
        throw error;
      } finally {
        inTransaction = false;
      }
    },
    close: vi.fn(async () => {}),
  };
  return {
    connect: vi.fn(async () => sql),
    calls,
    pageStarts,
    target,
    checkpoints,
    close: sql.close,
    failNextCheckpoint() {
      failCheckpoint = true;
    },
  };
}

describe('Hive to Worlds Labs copy', () => {
  it('defaults to count-only queries and reports the batch plan', async () => {
    const { connect, calls, close } = mockSql();
    const summary = await runHiveCopy(
      parseCopyArgs(['--batch-size', '2'], local),
      connect
    );
    expect(summary.mode).toBe('dry-run');
    expect(summary.tables[0]).toMatchObject({
      sourceCount: 3,
      targetCount: 0,
      plannedBatches: 2,
      copiedRows: 0,
      skippedRows: 0,
      parityOk: false,
    });
    expect(calls).toHaveLength(COPY_TABLES.length);
    expect(
      calls.every(
        (query) => query.startsWith('SELECT') && query.includes('COUNT(*)')
      )
    ).toBe(true);
    expect(close).toHaveBeenCalledOnce();
  });

  it('keeps an existing target and its checkpoints intact while reporting the execute plan', async () => {
    const f = mockSql();
    f.target.add('1');
    f.checkpoints.set('hive_members', { cursor_key: '1', completed: false });
    const args = ['--batch-size', '2'];

    const preview = await runHiveCopy(parseCopyArgs(args, local), f.connect);
    expect([...f.target]).toEqual(['1']);
    expect([...f.checkpoints]).toEqual([
      ['hive_members', { cursor_key: '1', completed: false }],
    ]);
    expect(preview.batches).toBe(0);
    expect(
      preview.tables.find(({ source }) => source === 'hive_members')
    ).toMatchObject({
      sourceCount: 3,
      targetCount: 1,
      plannedBatches: 2,
      copiedRows: 0,
      skippedRows: 0,
      parityOk: false,
    });

    const execution = await runHiveCopy(
      parseCopyArgs([...args, ...ack], local),
      f.connect
    );
    const plan = (summary: typeof preview) =>
      summary.tables.map(({ source, target, sourceCount, plannedBatches }) => ({
        source,
        target,
        sourceCount,
        plannedBatches,
      }));
    expect(plan(execution)).toEqual(plan(preview));
    expect(
      execution.tables.find(({ source }) => source === 'hive_members')
    ).toMatchObject({
      targetCount: 3,
      copiedRows: 2,
      parityOk: true,
    });
    expect([...f.target]).toEqual(['1', '2', '3']);
    expect(f.checkpoints.get('hive_members')).toEqual({
      cursor_key: '3',
      completed: true,
    });
  });

  it.each([
    [['--execute'], local],
    [['--execute', '--confirm-iris-ack', 'bogus!'], local],
    [['--execute', '--confirm-iris-ack', 'IRIS-123\n'], local],
    [ack, 'postgres://remote.example/worlds'],
    [[...ack, '--target-env', 'prod'], local],
    [[...ack, '--allow-prod-copy'], `${local}?host=remote.example`],
  ])(
    'rejects missing or invalid execution fences before connecting',
    async (args, url) => {
      const { connect } = mockSql();
      await expect(
        runHiveCopy(parseCopyArgs(args, url), connect)
      ).rejects.toThrow();
      expect(connect).not.toHaveBeenCalled();
    }
  );

  it('allows a fenced non-local URL through to the injected executor', async () => {
    const { connect } = mockSql();
    const url = 'postgres://remote.example/worlds';
    await runHiveCopy(
      parseCopyArgs([...ack, '--allow-prod-copy'], url),
      connect
    );
    expect(connect).toHaveBeenCalledWith(url);
  });

  it('covers every Hive table and orders each target FK parent before its child', () => {
    const hive = readFileSync('apps/hive/db/001_schema.sql', 'utf8');
    const migrations = [
      '20261129030000_create_worlds_labs_core.sql',
      '20261129030001_create_worlds_labs_simulation.sql',
    ]
      .map((name) =>
        readFileSync(`apps/database/supabase/migrations/${name}`, 'utf8')
      )
      .join('\n');
    const sources = [
      ...hive.matchAll(/create table if not exists (hive_\w+) \(/g),
    ].map((match) => match[1]);
    expect(COPY_TABLES.map(({ source }) => source).sort()).toEqual(
      sources.sort()
    );
    const seen = new Set<string>();
    for (const table of COPY_TABLES) {
      const start = migrations.indexOf(
        `create table private.${table.target} (\n`
      );
      expect(start).toBeGreaterThanOrEqual(0);
      const ddl = migrations.slice(start, migrations.indexOf('\n);', start));
      const parents = new Set(
        [...ddl.matchAll(/references private\.(worlds_labs_\w+)\s*\(/g)].map(
          (match) => match[1]
        )
      );
      expect([...parents]).toEqual(table.parents);
      for (const parent of table.parents) expect(seen.has(parent)).toBe(true);
      seen.add(table.target);
    }
  });

  it('resumes at the saved key, skips duplicates on replay, and preserves the source', async () => {
    const { connect, calls, checkpoints, target, pageStarts } = mockSql();
    const args = [...ack, '--batch-size', '2'];
    const paused = await runHiveCopy(
      parseCopyArgs([...args, '--max-batches-per-run', '1'], local),
      connect
    );
    expect(paused.status).toBe('paused_at_batch_limit');
    expect(checkpoints.get('hive_members')?.cursor_key).toBe('2');
    expect([...target]).toEqual(['1', '2']);

    const resumed = await runHiveCopy(parseCopyArgs(args, local), connect);
    expect(resumed.status).toBe('completed');
    expect(resumed.tables[0]).toMatchObject({
      copiedRows: 1,
      skippedRows: 0,
      parityOk: true,
    });
    expect(pageStarts).toEqual([undefined, '2']);

    checkpoints.clear();
    const replayed = await runHiveCopy(parseCopyArgs(args, local), connect);
    expect(replayed.tables[0]).toMatchObject({
      copiedRows: 0,
      skippedRows: 3,
      parityOk: true,
    });
    expect([...target]).toEqual(['1', '2', '3']);
    expect(calls.join('\n')).not.toMatch(
      /\b(?:DELETE|TRUNCATE|DROP|ALTER)\b|UPDATE\s+public\./i
    );
    expect(
      calls
        .filter((query) => !query.startsWith('SELECT'))
        .every((query) => query.startsWith('INSERT INTO private.worlds_labs_'))
    ).toBe(true);
    expect(JSON.stringify([paused, resumed, replayed])).not.toContain(secret);
  });

  it('detects different keys when row counts match', async () => {
    const { connect, target } = mockSql();
    for (const key of ['1', '2', 'other']) target.add(key);
    const summary = await runHiveCopy(parseCopyArgs([], local), connect);
    expect(summary.tables[0]).toMatchObject({
      sourceCount: 3,
      targetCount: 3,
      parityOk: false,
    });
  });

  it('rolls the target batch back when checkpoint persistence fails', async () => {
    const { connect, target, checkpoints, close, failNextCheckpoint } =
      mockSql();
    failNextCheckpoint();
    await expect(
      runHiveCopy(parseCopyArgs(ack, local), connect)
    ).rejects.toThrow('Injected checkpoint failure');
    expect(target.size).toBe(0);
    expect(checkpoints.size).toBe(0);
    expect(close).toHaveBeenCalledOnce();
  });
});
