import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { COPY_TABLES } from './copy-hive-to-labs-tables.ts';
import { parseCopyArgs, runHiveCopy } from './copy-hive-to-labs.ts';

const LOCAL_URL = 'postgres://localhost/worlds';
const EXECUTE_FLAGS = ['--execute', '--confirm-iris-ack', 'IRIS-DRYRUN-01'];
const ROW_SENTINEL = 'sensitive-row-payload@example.invalid';

const TABLE_BY_SOURCE = new Map(
  COPY_TABLES.map((entry) => [entry.source, entry])
);
const TABLE_BY_TARGET = new Map(
  COPY_TABLES.map((entry) => [entry.target, entry])
);

const WRITE_OR_LOCK_SQL =
  /\b(?:INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT|REVOKE|pg_advisory_xact_lock)\b/iu;

function uuidFor(tableIndex, rowIndex) {
  const prefix = String(tableIndex + 1).padStart(8, '0');
  const suffix = String(rowIndex + 1).padStart(12, '0');
  return `${prefix}-0000-4000-8000-${suffix}`;
}

function createMultiTableHarness(seedCounts, options = {}) {
  const sourceRows = new Map();
  const targetRows = new Map();
  const checkpoints = new Map();

  COPY_TABLES.forEach((table, tableIndex) => {
    const count = seedCounts[table.source] ?? 0;
    const ids = Array.from({ length: count }, (_, i) => uuidFor(tableIndex, i));
    sourceRows.set(table.source, ids);

    const existingCount = options.preExistingTargetCounts?.[table.source] ?? 0;
    targetRows.set(table.target, new Set(ids.slice(0, existingCount)));

    const checkpoint = options.preExistingCheckpoints?.[table.source];
    if (checkpoint) {
      checkpoints.set(table.source, { ...checkpoint });
    }
  });

  const queries = [];
  let inTransaction = false;

  const query = mock.fn(async (statement, parameters = []) => {
    queries.push(statement);
    assert.ok(!statement.includes(ROW_SENTINEL));

    if (statement.includes('COUNT(*)')) {
      assert.equal(inTransaction, false);
      const sourceMatch = statement.match(/FROM public\.([a-z0-9_]+)/u);
      const sourceName = sourceMatch?.[1];
      const table = sourceName ? TABLE_BY_SOURCE.get(sourceName) : undefined;
      if (!table) {
        throw new Error(`Unknown source table in count: ${statement}`);
      }
      if (options.failOnCountTable === table.source) {
        throw new Error(`Injected count failure on ${table.source}`);
      }
      const src = sourceRows.get(table.source) ?? [];
      const tgt = targetRows.get(table.target) ?? new Set();
      const missing = src.filter((id) => !tgt.has(id)).length;
      return [
        {
          source_count: String(src.length),
          target_count: String(tgt.size),
          missing_count: String(missing),
        },
      ];
    }

    assert.equal(inTransaction, true);
    if (statement.includes('pg_advisory_xact_lock')) return [];
    if (statement.includes('AS cursor_key')) {
      const checkpoint = checkpoints.get(String(parameters[0]));
      return checkpoint ? [checkpoint] : [];
    }

    if (statement.startsWith('SELECT') && statement.includes('ORDER BY')) {
      const sourceMatch = statement.match(/FROM public\.([a-z0-9_]+)/u);
      const table = sourceMatch?.[1]
        ? TABLE_BY_SOURCE.get(sourceMatch[1])
        : undefined;
      if (!table) {
        throw new Error(`Unknown source table in select: ${statement}`);
      }
      const limit = Number(parameters[0]);
      const cursor = parameters[1];
      const ids = (sourceRows.get(table.source) ?? [])
        .filter((id) => cursor === undefined || id > String(cursor))
        .slice(0, limit);
      return ids.map((id) => ({
        ...Object.fromEntries(
          Object.keys(table.columns).map((col) => [col, ROW_SENTINEL])
        ),
        [table.key]: id,
      }));
    }

    if (
      statement.startsWith('INSERT INTO private.worlds_labs_migration_cursors')
    ) {
      const [sourceTable, cursorKey, , done] = parameters;
      checkpoints.set(String(sourceTable), {
        cursor_key: cursorKey === null ? null : String(cursorKey),
        completed: done === 1,
      });
      return [];
    }

    if (statement.startsWith('INSERT INTO private.worlds_labs_')) {
      const targetMatch = statement.match(/INSERT INTO private\.([a-z0-9_]+)/u);
      const table = targetMatch?.[1]
        ? TABLE_BY_TARGET.get(targetMatch[1])
        : undefined;
      if (!table) {
        throw new Error(`Unknown target table in insert: ${statement}`);
      }
      const columnNames = Object.keys(table.columns);
      const keyIndex = columnNames.indexOf(table.key);
      const width = columnNames.length;
      const tgt = targetRows.get(table.target);
      const inserted = [];
      for (let offset = 0; offset < parameters.length; offset += width) {
        const key = String(parameters[offset + keyIndex]);
        if (!tgt.has(key)) {
          tgt.add(key);
          inserted.push({ inserted: 1 });
        }
      }
      return inserted;
    }

    throw new Error(`Unexpected SQL: ${statement}`);
  });

  const transaction = mock.fn(async (work) => {
    inTransaction = true;
    try {
      return await work({ query });
    } finally {
      inTransaction = false;
    }
  });

  const close = mock.fn(async () => {});
  const sql = { query, transaction, close };
  const connect = mock.fn(async () => sql);

  const snapshotState = () => ({
    targets: Object.fromEntries(
      [...targetRows.entries()].map(([name, ids]) => [name, [...ids]])
    ),
    checkpoints: Object.fromEntries(
      [...checkpoints.entries()].map(([name, cp]) => [name, { ...cp }])
    ),
  });

  return { connect, queries, query, transaction, close, snapshotState };
}

function extractPlan(summary) {
  return summary.tables.map(
    ({ source, target, sourceCount, plannedBatches }) => ({
      source,
      target,
      sourceCount,
      plannedBatches,
    })
  );
}

const DATASET = {
  hive_members: 5,
  hive_servers: 2,
  hive_world_states: 2,
  hive_npcs: 4,
  hive_npc_needs: 4,
  hive_simulation_ticks: 1,
};

describe('D2 Hive-to-Labs copy tool dry-run invariants', () => {
  it('performs zero writes, zero transactions, and zero state mutations across all 19 tables', async () => {
    const h = createMultiTableHarness(DATASET, {
      preExistingTargetCounts: { hive_members: 2, hive_servers: 1 },
      preExistingCheckpoints: {
        hive_members: { cursor_key: uuidFor(0, 1), completed: false },
      },
    });
    const before = h.snapshotState();

    const summary = await runHiveCopy(
      parseCopyArgs(['--batch-size', '2'], LOCAL_URL),
      h.connect
    );

    assert.equal(summary.mode, 'dry-run');
    assert.equal(summary.status, 'completed');
    assert.equal(summary.batches, 0);
    assert.equal(h.transaction.mock.callCount(), 0);
    assert.equal(h.query.mock.callCount(), COPY_TABLES.length);
    assert.equal(h.queries.length, COPY_TABLES.length);
    for (const statement of h.queries) {
      assert.doesNotMatch(statement, WRITE_OR_LOCK_SQL);
      assert.equal(statement.startsWith('SELECT'), true);
      assert.equal(statement.includes('COUNT(*)'), true);
    }
    assert.deepEqual(h.snapshotState(), before);
    assert.equal(
      summary.tables.every((t) => t.copiedRows === 0 && t.skippedRows === 0),
      true
    );
    assert.equal(JSON.stringify(summary).includes(ROW_SENTINEL), false);
    assert.equal(h.close.mock.callCount(), 1);
  });

  const batchCases = [
    { label: 'batchSize=1', args: ['--batch-size', '1'], effectiveBatch: 1 },
    { label: 'batchSize=2', args: ['--batch-size', '2'], effectiveBatch: 2 },
    { label: 'batchSize=3', args: ['--batch-size', '3'], effectiveBatch: 3 },
    { label: 'default batchSize=250', args: [], effectiveBatch: 250 },
    {
      label: 'clamped low batchSize=0 -> 1',
      args: ['--batch-size', '0'],
      effectiveBatch: 1,
    },
    {
      label: 'clamped high batchSize=9999 -> 500',
      args: ['--batch-size', '9999'],
      effectiveBatch: 500,
    },
  ];

  for (const { label, args, effectiveBatch } of batchCases) {
    it(`reports the exact same multi-table plan as a real execute run (${label})`, async () => {
      const dryHarness = createMultiTableHarness(DATASET, {
        preExistingTargetCounts: { hive_members: 1, hive_npcs: 2 },
      });
      const realHarness = createMultiTableHarness(DATASET, {
        preExistingTargetCounts: { hive_members: 1, hive_npcs: 2 },
      });

      const dryRun = await runHiveCopy(
        parseCopyArgs(args, LOCAL_URL),
        dryHarness.connect
      );
      const realRun = await runHiveCopy(
        parseCopyArgs([...args, ...EXECUTE_FLAGS], LOCAL_URL),
        realHarness.connect
      );

      assert.equal(dryRun.mode, 'dry-run');
      assert.equal(realRun.mode, 'execute');
      assert.equal(realRun.status, 'completed');
      assert.equal(dryHarness.transaction.mock.callCount(), 0);
      assert.ok(realHarness.transaction.mock.callCount() > 0);

      assert.deepEqual(extractPlan(dryRun), extractPlan(realRun));
      for (const table of dryRun.tables) {
        assert.equal(
          table.plannedBatches,
          Math.ceil(table.sourceCount / effectiveBatch)
        );
      }
      assert.equal(
        realRun.tables.every((t) => t.parityOk),
        true
      );
    });
  }

  it('allows dry-run against prod/remote URL without write fences and still validates inputs and closes on error', async () => {
    const remoteUrl = 'postgresql://db.example.invalid/worlds?sslmode=require';
    const remoteHarness = createMultiTableHarness({ hive_members: 2 });
    const summary = await runHiveCopy(
      parseCopyArgs(['--target-env', 'prod'], remoteUrl),
      remoteHarness.connect
    );
    assert.equal(summary.mode, 'dry-run');
    assert.equal(remoteHarness.transaction.mock.callCount(), 0);
    assert.equal(remoteHarness.close.mock.callCount(), 1);

    const invalidHarness = createMultiTableHarness({});
    for (const [args, url] of [
      [[], 'http://localhost/worlds'],
      [[], 'postgres://localhost/'],
      [[], `${LOCAL_URL}?application_name=bad`],
      [[], `${LOCAL_URL}#frag`],
      [['--batch-size', 'NaN'], LOCAL_URL],
      [['--max-batches-per-run', 'Infinity'], LOCAL_URL],
    ]) {
      await assert.rejects(() =>
        runHiveCopy(parseCopyArgs([...args], url), invalidHarness.connect)
      );
    }
    assert.equal(invalidHarness.connect.mock.callCount(), 0);

    const failingHarness = createMultiTableHarness(DATASET, {
      failOnCountTable: 'hive_servers',
    });
    await assert.rejects(
      () => runHiveCopy(parseCopyArgs([], LOCAL_URL), failingHarness.connect),
      /Injected count failure on hive_servers/
    );
    assert.equal(failingHarness.transaction.mock.callCount(), 0);
    assert.equal(failingHarness.close.mock.callCount(), 1);
  });
});
