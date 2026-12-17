#!/usr/bin/env node
// Verifies the office_create_item restricted-parent migration on an owned,
// disposable local Supabase stack: the function contract before and after,
// the counts-only notice, the Office pgTAP fixtures, and two independent
// connections racing a create against a folder turning restricted.
// Run from the repository root; it never targets a linked project.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { assertStrictTap } from './programming-database-tap.mjs';
import { ensureSupabaseBinary, runCommand } from './run-supabase.js';
import {
  chooseAvailablePortBlock,
  deriveIsolatedIdentity,
  hasProjectCollision,
  removeDisposableRoot,
  runIsolatedLifecycle,
  stageDisposableProject,
} from './run-supabase-isolated.js';

const MIGRATION =
  'supabase/migrations/20261217130000_office_create_item_restricted_parent.sql';
const SIGNATURE =
  'private.office_create_item(uuid,text,uuid,text,jsonb,integer,text,uuid)';
const TESTS = [
  'office-create-item-restricted-parent.sql',
  'office-item-roles-follow-membership.sql',
  'office-items.sql',
];
const EXCLUDED =
  'gotrue,realtime,storage-api,imgproxy,kong,mailpit,postgrest,postgres-meta,studio,edge-runtime,logflare,vector,supavisor';
const ID = (suffix) => `7f320000-0000-4000-8000-0000000000${suffix}`;
const MANAGER = ID('01');
const WS = ID('10');

const root = process.cwd();
const headSha = execFileSync('git', ['rev-parse', 'HEAD'], {
  encoding: 'utf8',
}).trim();
const identity = deriveIsolatedIdentity({ headSha, repositoryPath: root });
const names = execFileSync('docker', ['ps', '-a', '--format', '{{.Names}}'], {
  encoding: 'utf8',
})
  .trim()
  .split('\n');
if (hasProjectCollision(identity.projectId, names))
  throw new Error('Owned isolated project already exists; clean it first');
const trackedFiles = execFileSync(
  'git',
  ['ls-files', '--cached', '-z', 'apps/database/supabase'],
  { encoding: 'utf8' }
)
  .split('\0')
  .filter(Boolean)
  .sort();
const migrationSql = readFileSync(path.join('apps/database', MIGRATION));
console.log(
  `Migration ${MIGRATION} sha256 ${createHash('sha256').update(migrationSql).digest('hex')}; source ${headSha}`
);
const ports = await chooseAvailablePortBlock(identity);
const metadata = await stageDisposableProject({
  repositoryRoot: root,
  headSha,
  projectId: identity.projectId,
  basePort: ports.basePort,
  trackedFiles,
  testPath: `supabase/tests/${TESTS[0]}`,
});
let binary;
try {
  binary = await ensureSupabaseBinary(path.join(root, 'apps/database'));
} catch (error) {
  await removeDisposableRoot(metadata.disposableRoot);
  throw error;
}

const psqlArgs = [
  'exec',
  '-i',
  `supabase_db_${metadata.projectId}`,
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
];
const sql = (input) =>
  execFileSync('docker', psqlArgs, {
    input,
    encoding: 'utf8',
    timeout: 60_000,
    maxBuffer: 8 * 1024 * 1024,
  });

function contract(label) {
  const row = sql(`select json_build_object(
    'owner', pg_get_userbyid(proowner),
    'security_definer', prosecdef,
    'config', proconfig,
    'acl', proacl::text[],
    'definition_sha256', encode(sha256(convert_to(pg_get_functiondef(oid), 'UTF8')), 'hex'))
    from pg_proc where oid = '${SIGNATURE}'::regprocedure;`);
  console.log(`Contract ${label}: ${row.trim()}`);
  return JSON.parse(row);
}

// A restricted item whose creator is still a member but holds no role, so the
// migration's notice has one row to count.
function seedCountedItem() {
  sql(`insert into auth.users (id, email) values ('${MANAGER}', 'office-race@example.test');
    insert into public.users (id) values ('${MANAGER}') on conflict (id) do nothing;
    insert into public.workspaces (id, name, creator_id) values ('${WS}', 'Office race', '${MANAGER}');
    insert into public.workspace_members (ws_id, user_id, type) values ('${WS}', '${MANAGER}', 'MEMBER')
      on conflict (ws_id, user_id) do nothing;
    insert into private.office_items (id, ws_id, kind, title, content, content_schema, visibility, created_by)
      values ('${ID('a1')}', '${WS}', 'doc', 'Counted', '{}'::jsonb, 'doc', 'restricted', '${MANAGER}');`);
}

function applyMigration() {
  const result = spawnSync('docker', psqlArgs, {
    input: migrationSql,
    encoding: 'utf8',
    timeout: 60_000,
  });
  const notices = result.stderr
    .split('\n')
    .filter((line) => line.includes('NOTICE'));
  console.log(notices.join('\n'));
  if (result.status !== 0)
    throw new Error(`Migration failed (${result.status}): ${result.stderr}`);
  assert.ok(
    notices.some((line) =>
      /office restricted items whose member creator holds no role: 1$/u.test(
        line
      )
    ),
    'the counts-only notice reports the seeded item'
  );
}

function session() {
  const child = spawn('docker', psqlArgs, { stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  // A connection that already stopped on an error must not crash the run.
  child.stdin.on('error', () => {});
  child.stdout.on('data', (data) => {
    stdout += data;
  });
  child.stderr.on('data', (data) => {
    stderr += data;
  });
  const finished = new Promise((resolve) =>
    child.on('exit', (code) => resolve(code))
  );
  return { child, finished, out: () => stdout, err: () => stderr };
}

async function until(read, description) {
  for (let i = 0; i < 200; i++) {
    if (read()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Race observation missing: ${description}`);
}

const createCall = (parent, title) =>
  `select 'CREATED:' || id from private.office_create_item('${WS}', 'doc', '${parent}', '${title}', '{}'::jsonb, 1, 'workspace', '${MANAGER}');`;
const restrict = (parent) =>
  `update private.office_items set visibility = 'restricted' where id = '${parent}';`;

// The first connection holds its transaction open; the second must wait for
// it, then both commit and the outcome is read back.
async function race(name, firstSql, secondSql) {
  const first = session();
  const second = session();
  try {
    first.child.stdin.write(
      `begin; set local statement_timeout = '20s'; select 'FIRST:' || pg_backend_pid(); ${firstSql}\nselect 'FIRST_READY';\n`
    );
    await until(() => first.out().includes('FIRST_READY'), `${name} first`);
    const firstPid = Number(/FIRST:(\d+)/u.exec(first.out())[1]);
    second.child.stdin.write(
      `begin; set local statement_timeout = '20s'; select 'SECOND:' || pg_backend_pid(); ${secondSql}\ncommit;\n`
    );
    await until(() => /SECOND:\d+/u.test(second.out()), `${name} second`);
    const secondPid = Number(/SECOND:(\d+)/u.exec(second.out())[1]);
    await until(
      () =>
        sql(
          `select ${firstPid} = any(pg_blocking_pids(${secondPid}));`
        ).trim() === 't',
      `${name}: second connection blocked by the first`
    );
    console.log(`${name}: ${secondPid} waited on ${firstPid}`);
    first.child.stdin.end('commit;\n');
    second.child.stdin.end();
    return {
      first: { code: await first.finished, out: first.out() },
      second: {
        code: await second.finished,
        out: second.out(),
        err: second.err(),
      },
    };
  } finally {
    for (const connection of [first, second]) {
      if (connection.child.exitCode === null) connection.child.kill('SIGTERM');
    }
  }
}

async function raceParentTurningRestricted() {
  for (const [title, id] of [
    ['Create first', ID('b1')],
    ['Restrict first', ID('b2')],
  ]) {
    sql(`insert into private.office_items (id, ws_id, kind, title, visibility, created_by)
      values ('${id}', '${WS}', 'folder', '${title}', 'workspace', '${MANAGER}');`);
  }
  const createFirst = await race(
    'create, then restrict',
    createCall(ID('b1'), 'Before restriction'),
    restrict(ID('b1'))
  );
  assert.equal(createFirst.first.code, 0);
  assert.equal(createFirst.second.code, 0);
  const restrictFirst = await race(
    'restrict, then create',
    restrict(ID('b2')),
    createCall(ID('b2'), 'After restriction')
  );
  assert.equal(restrictFirst.first.code, 0);
  assert.notEqual(restrictFirst.second.code, 0);
  assert.match(
    restrictFirst.second.err,
    /Office creator has no access to the destination/u
  );
  const outcome = JSON.parse(
    sql(`select json_build_object(
      'before', (select json_agg(m.role) from private.office_items i
        join private.office_item_members m on m.item_id = i.id
        where i.parent_id = '${ID('b1')}'),
      'after', (select count(*) from private.office_items where parent_id = '${ID('b2')}'),
      'folders', (select json_agg(visibility order by id) from private.office_items
        where id in ('${ID('b1')}', '${ID('b2')}')));`)
  );
  assert.deepEqual(outcome, {
    before: ['admin'],
    after: 0,
    folders: ['restricted', 'restricted'],
  });
  console.log(
    'Restriction race PASS: a create that locked the folder first completes; a create that waits on a restriction is refused'
  );
}

const stagedMigration = path.join(metadata.disposableRoot, MIGRATION);
const heldMigration = `${stagedMigration}.held`;
const runner = async (command, args, cwd) => {
  if (args.includes('reset')) {
    renameSync(stagedMigration, heldMigration);
    try {
      const result = await runCommand(command, args, cwd, { stdio: 'inherit' });
      if (result.code !== 0) return result;
    } finally {
      renameSync(heldMigration, stagedMigration);
    }
    const before = contract('before');
    seedCountedItem();
    applyMigration();
    const after = contract('after');
    for (const key of ['owner', 'security_definer', 'config', 'acl'])
      assert.deepEqual(after[key], before[key], `${key} is unchanged`);
    assert.notEqual(after.definition_sha256, before.definition_sha256);
    return { code: 0 };
  }
  if (args.includes('test')) {
    for (const test of TESTS) {
      const tap = sql(
        readFileSync(path.join(metadata.disposableRoot, 'supabase/tests', test))
      );
      console.log(`# ${test}\n${tap}`);
      assertStrictTap(tap);
    }
    await raceParentTurningRestricted();
    return { code: 0 };
  }
  return runCommand(
    command,
    args.includes('start') ? [...args, '--exclude', EXCLUDED] : args,
    cwd,
    { stdio: args.includes('start') ? 'ignore' : 'inherit' }
  );
};
process.exitCode = await runIsolatedLifecycle({
  binaryPath: binary,
  metadata,
  runner,
});
