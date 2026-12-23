#!/usr/bin/env node
import { execFile, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { verifyBaseCheck } from './finance-instruments-base-check.mjs';
import { runLinkRaces } from './finance-instruments-link-races.mjs';
import { ensureSupabaseBinary, runCommand } from './run-supabase.js';
import {
  chooseAvailablePortBlock,
  deriveIsolatedIdentity,
  hasProjectCollision,
  removeDisposableRoot,
  runIsolatedLifecycle,
  stageDisposableProject,
} from './run-supabase-isolated.js';

const execFileAsync = promisify(execFile);
const repositoryRoot = process.cwd();
const headSha = execFileSync('git', ['rev-parse', 'HEAD'], {
  encoding: 'utf8',
}).trim();
const identity = deriveIsolatedIdentity({
  headSha,
  repositoryPath: repositoryRoot,
});
const names = execFileSync('docker', ['ps', '-a', '--format', '{{.Names}}'], {
  encoding: 'utf8',
})
  .trim()
  .split('\n');
if (hasProjectCollision(identity.projectId, names))
  throw new Error('Owned isolated project collision');

const trackedFiles = execFileSync(
  'git',
  ['ls-files', '-z', 'apps/database/supabase'],
  { encoding: 'utf8' }
)
  .split('\0')
  .filter(Boolean);

const fixtures = trackedFiles
  .filter((file) =>
    /^apps\/database\/supabase\/tests\/finance-instruments-[a-z0-9-]+\.sql$/.test(
      file
    )
  )
  .map((file) => path.basename(file))
  .sort();

if (fixtures.length === 0) {
  throw new Error('No finance-instruments pgTAP fixtures found');
}

console.log(`Finance instruments pgTAP fixtures: ${fixtures.join(', ')}`);
const ports = await chooseAvailablePortBlock(identity);
const metadata = await stageDisposableProject({
  repositoryRoot,
  headSha,
  projectId: identity.projectId,
  basePort: ports.basePort,
  trackedFiles,
  testPath: `supabase/tests/${fixtures[0]}`,
});
console.log(
  `Exact source: ${headSha}; isolated project: ${metadata.projectId}`
);

let binaryPath;
try {
  for (const file of trackedFiles.filter(
    (file) => !file.endsWith('/supabase/config.toml')
  )) {
    if (
      !readFileSync(file).equals(
        readFileSync(
          path.resolve(
            metadata.disposableRoot,
            file.replace('apps/database/', '')
          )
        )
      )
    )
      throw new Error(`Isolated source snapshot mismatch: ${file}`);
  }
  binaryPath = await ensureSupabaseBinary(
    path.resolve(repositoryRoot, 'apps/database')
  );
} catch (error) {
  await removeDisposableRoot(metadata.disposableRoot);
  throw error;
}

function psqlExec(container, sql) {
  return execFileAsync(
    'docker',
    [
      'exec',
      container,
      'psql',
      '-X',
      '-A',
      '-t',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'supabase_admin',
      '--dbname',
      'postgres',
      '-c',
      sql,
    ],
    { encoding: 'utf8' }
  );
}

function psqlScript(container, sql) {
  const connection = ['-U', 'supabase_admin', '--dbname', 'postgres'];
  return execFileSync(
    'docker',
    ['exec', '-i', container, 'psql', '-X', '-q', '-A', '-t'].concat([
      '-v',
      'ON_ERROR_STOP=1',
      ...connection,
      '-f',
      '-',
    ]),
    // The list of removable pieces can pass the default limit of 1 MiB.
    { encoding: 'utf8', input: sql, maxBuffer: 64 * 1024 * 1024 }
  );
}

function readMigrations(pattern) {
  const files = trackedFiles.filter((file) => pattern.test(file));
  if (files.length === 0) throw new Error(`No migration matches ${pattern}`);
  return files.map((file) => readFileSync(file, 'utf8')).join('\n');
}

async function runConcurrencyRaces(container) {
  console.log('=== PG17 Concurrency Race Tests (§11.7) ===');
  await psqlExec(
    container,
    `
    insert into public.users (id) values ('16819000-0000-4000-8000-000000000001') on conflict do nothing;
    insert into public.workspaces (id, name, personal, creator_id)
      values ('16819000-0000-4000-8000-000000000010', 'Synthetic Race WS', false, '16819000-0000-4000-8000-000000000001') on conflict do nothing;
    insert into public.workspace_members (ws_id, user_id, type)
      values ('16819000-0000-4000-8000-000000000010', '16819000-0000-4000-8000-000000000001', 'MEMBER') on conflict do nothing;
    insert into private.workspace_wallets (id, ws_id, name, type, currency, balance) values
      ('16819000-0000-4000-8000-000000000101', '16819000-0000-4000-8000-000000000010', 'Race Holding', 'STANDARD', 'VND', 0),
      ('16819000-0000-4000-8000-000000000102', '16819000-0000-4000-8000-000000000010', 'Race Cash', 'STANDARD', 'VND', 5000000000)
      on conflict do nothing;
    `
  );

  const { stdout: prodIdOut } = await psqlExec(
    container,
    `select private.create_finance_instrument_product(
      '16819000-0000-4000-8000-000000000010',
      '16819000-0000-4000-8000-000000000001',
      'Synthetic Race Bank', 'Synthetic Race CD',
      '16819000-0000-4000-8000-000000000101'
    )->>'id';`
  );
  const prodId = prodIdOut.trim();

  const { stdout: tbl1Out } = await psqlExec(
    container,
    `select private.create_finance_rate_table(
      '16819000-0000-4000-8000-000000000010',
      '16819000-0000-4000-8000-000000000001',
      '${prodId}', date '2025-11-01', null,
      '[{"min_days":1,"max_days":1830}]'::jsonb,
      '[{"min_amount":0,"max_amount":null}]'::jsonb,
      '[{"band_index":0,"tier_index":0,"annual_rate":8.5}]'::jsonb,
      'active'
    )->>'id';`
  );
  const tbl1Id = tbl1Out.trim();

  await psqlExec(
    container,
    `select private.create_finance_instrument_lot(
      '16819000-0000-4000-8000-000000000010',
      '16819000-0000-4000-8000-000000000001',
      '16819000-0000-4000-8000-000000001001',
      '${prodId}', 3, date '2026-01-01', '${tbl1Id}'
    );`
  );

  // Race 1: Concurrent double-sale on the same lot
  const saleA = psqlExec(
    container,
    `begin;
     select private.dispose_finance_instrument_lot(
       '16819000-0000-4000-8000-000000000010',
       '16819000-0000-4000-8000-000000000001',
       '16819000-0000-4000-8000-000000003001',
       '16819000-0000-4000-8000-000000001001',
       date '2026-07-04', 3, 'Buyer A',
       '16819000-0000-4000-8000-000000000102'
     );
     select pg_sleep(0.8);
     commit;`
  );
  await new Promise((r) => setTimeout(r, 150));
  const saleB = psqlExec(
    container,
    `select private.dispose_finance_instrument_lot(
       '16819000-0000-4000-8000-000000000010',
       '16819000-0000-4000-8000-000000000001',
       '16819000-0000-4000-8000-000000003002',
       '16819000-0000-4000-8000-000000001001',
       date '2026-07-04', 3, 'Buyer B',
       '16819000-0000-4000-8000-000000000102'
     );`
  ).then(
    () => ({ ok: true }),
    (err) => ({ ok: false, stderr: String(err.stderr || err.message) })
  );

  await saleA;
  const resB = await saleB;
  if (resB.ok || !resB.stderr.includes('Lot is no longer holding')) {
    throw new Error(
      `Race 1 (concurrent double-sale) failed: expected Lot is no longer holding, got ${JSON.stringify(resB)}`
    );
  }
  const { stdout: dispCount } = await psqlExec(
    container,
    `select count(*) from private.finance_instrument_disposals where lot_id = '16819000-0000-4000-8000-000000001001';`
  );
  if (dispCount.trim() !== '1') {
    throw new Error(`Race 1 expected 1 disposal, found ${dispCount.trim()}`);
  }
  console.log(
    'ok - Race 1: concurrent double-sale serialized by FOR UPDATE; second buyer refused'
  );

  // Race 2: Table edit (FOR UPDATE) racing new lot creation (FOR SHARE) on an unused draft table
  const { stdout: tbl2Out } = await psqlExec(
    container,
    `select private.create_finance_rate_table(
      '16819000-0000-4000-8000-000000000010',
      '16819000-0000-4000-8000-000000000001',
      '${prodId}', date '2026-06-01', null,
      '[{"min_days":1,"max_days":1830}]'::jsonb,
      '[{"min_amount":0,"max_amount":null}]'::jsonb,
      '[{"band_index":0,"tier_index":0,"annual_rate":9.0}]'::jsonb,
      'draft'
    )->>'id';`
  );
  const tbl2Id = tbl2Out.trim();

  const lotTx = psqlExec(
    container,
    `begin;
     select private.create_finance_instrument_lot(
       '16819000-0000-4000-8000-000000000010',
       '16819000-0000-4000-8000-000000000001',
       '16819000-0000-4000-8000-000000001002',
       '${prodId}', 1, date '2026-06-10', '${tbl2Id}'
     );
     select pg_sleep(0.8);
     commit;`
  );
  await new Promise((r) => setTimeout(r, 150));
  const editTx = psqlExec(
    container,
    `select private.update_finance_draft_rate_table(
       '16819000-0000-4000-8000-000000000010',
       '16819000-0000-4000-8000-000000000001',
       '${tbl2Id}', date '2026-06-01', null,
       '[{"min_days":1,"max_days":1830}]'::jsonb,
       '[{"min_amount":0,"max_amount":null}]'::jsonb,
       '[{"band_index":0,"tier_index":0,"annual_rate":9.5}]'::jsonb,
       'Raced edit'
     );`
  ).then(
    () => ({ ok: true }),
    (err) => ({ ok: false, stderr: String(err.stderr || err.message) })
  );

  await lotTx;
  const resEdit = await editTx;
  if (resEdit.ok || !resEdit.stderr.includes('Rate table is in use')) {
    throw new Error(
      `Race 2 (table edit vs new lot) failed: expected Rate table is in use, got ${JSON.stringify(resEdit)}`
    );
  }
  console.log(
    'ok - Race 2: table edit vs new lot serialized by FOR SHARE/FOR UPDATE; edit refused once lot committed'
  );

  // Race 3 (Finding 26): concurrent grid INSERT during lot creation holding FOR SHARE
  const { stdout: tbl3Out } = await psqlExec(
    container,
    `select private.create_finance_rate_table(
      '16819000-0000-4000-8000-000000000010',
      '16819000-0000-4000-8000-000000000001',
      '${prodId}', date '2027-01-01', null,
      '[{"min_days":1,"max_days":1830}]'::jsonb,
      '[{"min_amount":0,"max_amount":null}]'::jsonb,
      '[{"band_index":0,"tier_index":0,"annual_rate":8.5}]'::jsonb,
      'draft'
    )->>'id';`
  );
  const tbl3Id = tbl3Out.trim();
  const lotRace26 = psqlExec(
    container,
    `begin;
     select private.create_finance_instrument_lot(
       '16819000-0000-4000-8000-000000000010',
       '16819000-0000-4000-8000-000000000001',
       '16819000-0000-4000-8000-000000001026',
       '${prodId}', 1, date '2027-01-10', '${tbl3Id}'
     );
     select pg_sleep(1.0);
     commit;`
  );
  await new Promise((r) => setTimeout(r, 250));
  const gridInsRace26 = psqlExec(
    container,
    `insert into private.finance_rate_table_bands (ws_id, table_id, band_index, min_days, max_days)
     values ('16819000-0000-4000-8000-000000000010', '${tbl3Id}', 1, 1831, 2000);`
  ).then(
    () => ({ ok: true }),
    (err) => ({ ok: false, stderr: String(err.stderr || err.message) })
  );
  await lotRace26;
  const resGrid26 = await gridInsRace26;
  if (
    resGrid26.ok ||
    !resGrid26.stderr.includes('Rate table grid is immutable')
  ) {
    throw new Error(
      `Race 3 (Finding 26 grid INSERT vs lot) failed: ${JSON.stringify(resGrid26)}`
    );
  }
  console.log(
    'ok - Race 3 (Finding 26): grid INSERT serialized against FOR SHARE lot create and refused'
  );

  // Race 4 (Finding 19): concurrent same-key lot creations serialize cleanly (one creates, one replays)
  const sameKeySql = `select private.create_finance_instrument_lot(
    '16819000-0000-4000-8000-000000000010',
    '16819000-0000-4000-8000-000000000001',
    '16819000-0000-4000-8000-000000001019',
    '${prodId}', 2, date '2025-11-15', '${tbl1Id}'
  )->>'idempotent_replay';`;
  const [rkA, rkB] = await Promise.all([
    psqlExec(container, sameKeySql),
    psqlExec(container, sameKeySql),
  ]);
  const replays = [rkA.stdout.trim(), rkB.stdout.trim()].sort();
  if (replays.join(',') !== 'false,true') {
    throw new Error(
      `Race 4 (Finding 19 same-key create) failed: got ${replays.join(',')}`
    );
  }
  console.log(
    'ok - Race 4 (Finding 19): concurrent same-key lot creation serialized (false, true replay)'
  );

  // Race 5 (Finding 8): child sale racing parent disposal void on partial-sold lot 1019
  const { stdout: disp19Out } = await psqlExec(
    container,
    `select private.dispose_finance_instrument_lot(
      '16819000-0000-4000-8000-000000000010',
      '16819000-0000-4000-8000-000000000001',
      '16819000-0000-4000-8000-000000003019',
      '16819000-0000-4000-8000-000000001019',
      date '2026-07-04', 1, 'Partial Buyer', '16819000-0000-4000-8000-000000000102'
    )->>'child_lot_id';`
  );
  const child19Id = disp19Out.trim();
  const [rChildSale, rParentVoid] = await Promise.all([
    psqlExec(
      container,
      `select private.dispose_finance_instrument_lot(
        '16819000-0000-4000-8000-000000000010',
        '16819000-0000-4000-8000-000000000001',
        '16819000-0000-4000-8000-000000003020',
        '${child19Id}',
        date '2026-07-05', 1, 'Child Buyer', '16819000-0000-4000-8000-000000000102'
      );`
    ).then(
      () => ({ ok: true }),
      (err) => ({ ok: false, stderr: String(err.stderr || err.message) })
    ),
    psqlExec(
      container,
      `select private.void_finance_instrument_event(
        '16819000-0000-4000-8000-000000000010',
        '16819000-0000-4000-8000-000000000001',
        'disposal', '16819000-0000-4000-8000-000000003019'
      );`
    ).then(
      () => ({ ok: true }),
      (err) => ({ ok: false, stderr: String(err.stderr || err.message) })
    ),
  ]);
  if (Number(rChildSale.ok) + Number(rParentVoid.ok) !== 1) {
    throw new Error(
      `Race 5 (Finding 8 child sale vs parent void) failed: ${JSON.stringify([rChildSale, rParentVoid])}`
    );
  }
  console.log(
    'ok - Race 5 (Finding 8): child sale vs parent disposal void serialized (exactly 1 succeeded)'
  );
  // Race 6 (Finding 7): concurrent disposal vs coupon record on same lot serialize via lineage lock
  await psqlExec(
    container,
    `select private.create_finance_instrument_lot(
      '16819000-0000-4000-8000-000000000010',
      '16819000-0000-4000-8000-000000000001',
      '16819000-0000-4000-8000-000000001007',
      '${prodId}', 2, date '2025-11-15', '${tbl1Id}'
    );`
  );
  const [rDisp7, rCoup7] = await Promise.all([
    psqlExec(
      container,
      `select private.dispose_finance_instrument_lot(
        '16819000-0000-4000-8000-000000000010',
        '16819000-0000-4000-8000-000000000001',
        '16819000-0000-4000-8000-000000003007',
        '16819000-0000-4000-8000-000000001007',
        date '2026-07-04', 2, 'Race7 Buyer', '16819000-0000-4000-8000-000000000102'
      );`
    ).then(
      () => ({ ok: true }),
      (err) => ({ ok: false, stderr: String(err.stderr || err.message) })
    ),
    psqlExec(
      container,
      `select private.record_finance_instrument_coupon(
        '16819000-0000-4000-8000-000000000010',
        '16819000-0000-4000-8000-000000000001',
        '16819000-0000-4000-8000-000000002007',
        '16819000-0000-4000-8000-000000001007',
        date '2026-06-01', 4000000, '16819000-0000-4000-8000-000000000102'
      );`
    ).then(
      () => ({ ok: true }),
      (err) => ({ ok: false, stderr: String(err.stderr || err.message) })
    ),
  ]);
  if (!rDisp7.ok) {
    throw new Error(
      `Race 6 (Finding 7 disposal) failed unexpectedly: ${JSON.stringify(rDisp7)}`
    );
  }
  const { stdout: net7Out } = await psqlExec(
    container,
    `select d.coupons_netted || ':' || coalesce((
       select sum(c.amount) from private.finance_instrument_coupons c
       where c.ws_id = d.ws_id and c.lot_id = d.lot_id and c.status = 'received'
     ), 0)
     from private.finance_instrument_disposals d
     where d.ws_id = '16819000-0000-4000-8000-000000000010'
       and d.id = '16819000-0000-4000-8000-000000003007';`
  );
  const [netted7, sum7] = net7Out.trim().split(':');
  if (netted7 !== sum7) {
    throw new Error(
      `Race 6 (Finding 7) inconsistent netting: netted=${netted7}, sum=${sum7}, coup=${JSON.stringify(rCoup7)}`
    );
  }
  console.log(
    `ok - Race 6 (Finding 7): disposal vs coupon serialized consistently (netted=${netted7}, couponOk=${rCoup7.ok})`
  );

  await runLinkRaces(
    async (sql) => (await psqlExec(container, sql)).stdout,
    { productId: prodId, rateTableId: tbl1Id }
  );

  await psqlExec(
    container,
    `delete from public.workspaces where id = '16819000-0000-4000-8000-000000000010';
     delete from public.workspace_members where user_id = '16819000-0000-4000-8000-000000000001';
     delete from public.workspaces where creator_id = '16819000-0000-4000-8000-000000000001' and personal;
     delete from public.users where id = '16819000-0000-4000-8000-000000000001';`
  );
}

const excluded =
  'gotrue,realtime,storage-api,imgproxy,kong,mailpit,postgrest,postgres-meta,studio,edge-runtime,logflare,vector,supavisor';

const runner = async (command, args, cwd) => {
  if (args.includes('test')) {
    const container = `supabase_db_${metadata.projectId}`;
    const { stdout: ver } = await psqlExec(container, 'select version();');
    console.log(`PG version: ${ver.trim()}`);
    for (const fixture of fixtures) {
      const target = `/tmp/${fixture}`;
      execFileSync('docker', [
        'cp',
        path.resolve(metadata.disposableRoot, 'supabase/tests', fixture),
        `${container}:${target}`,
      ]);
      const tap = execFileSync(
        'docker',
        [
          'exec',
          container,
          'psql',
          '-X',
          '-A',
          '-t',
          '-v',
          'ON_ERROR_STOP=1',
          '-U',
          'supabase_admin',
          '--dbname',
          'postgres',
          '-f',
          target,
        ],
        { encoding: 'utf8' }
      );
      console.log(`SQL fixture: ${fixture}\n${tap}`);
      const plan = tap.match(/^1\.\.(\d+)$/m);
      const passes = [...tap.matchAll(/^ok (\d+) - /gm)].map((match) =>
        Number(match[1])
      );
      if (
        !plan ||
        /^not ok /m.test(tap) ||
        passes.length !== Number(plan[1]) ||
        !passes.every((n, i) => n === i + 1)
      )
        return { code: 1 };
    }
    verifyBaseCheck((sql) => psqlScript(container, sql), {
      baseMigrations: readMigrations(/\/202612220916\d\d_[a-z_]+\.sql$/),
      migration: readMigrations(/_finance_instruments_integrity_guards\.sql$/),
    });
    await runConcurrencyRaces(container);
    return { code: 0 };
  }
  return runCommand(
    command,
    args.includes('start') ? [...args, '--exclude', excluded] : args,
    cwd,
    { stdio: 'inherit' }
  );
};

process.exitCode = await runIsolatedLifecycle({ binaryPath, metadata, runner });
