#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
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
import { runSsoConsumptionRace } from './sso-persistence-concurrency.mjs';
import {
  assertRehearsal,
  pilotReadinessRehearsal,
} from './sso-persistence-rehearsal.mjs';

// Run after supabase/tests/sso-persistence.sql against the same reset.
const ADDITIONAL_TESTS = [
  'supabase/tests/sso-signer-confirmation.sql',
  'supabase/tests/sso-pilot-readiness.sql',
];
// Rehearsed inside a rolled-back transaction after the tests, as the role a
// production rollback runs as (`postgres`, not the superuser that runs the
// tests), so a missing CREATEROLE, ADMIN OPTION or ownership fails here.
const PILOT_ROLLBACK =
  'apps/database/rollbacks/20261223060093_sso_pilot_readiness.rollback.sql';
const PILOT_MIGRATION =
  'apps/database/supabase/migrations/20261223060093_sso_pilot_readiness.sql';
const CONFLICT_ROLLBACK =
  'apps/database/rollbacks/20261223060094_sso_conflict_code.rollback.sql';
const CONFLICT_MIGRATION =
  'apps/database/supabase/migrations/20261223060094_sso_conflict_code.sql';
const ROLLBACK_REHEARSALS = [
  {
    file: CONFLICT_ROLLBACK,
    role: 'postgres',
    removed: `(SELECT count(*) FILTER (WHERE p.prosrc LIKE '%40001%') = 12
      AND count(*) FILTER (WHERE p.prosrc LIKE '%PT409%') = 0
      AND bool_and(p.prosecdef AND 'search_path=pg_catalog, pg_temp' = ANY(p.proconfig))
        FILTER (WHERE p.prosrc LIKE '%40001%')
      AND bool_and(has_function_privilege('service_role', p.oid, 'EXECUTE') = (n.nspname = 'public')
        AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
        AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE'))
        FILTER (WHERE p.prosrc LIKE '%40001%')
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname IN ('public', 'private') AND p.proname LIKE 'sso\\_%')`,
  },
  {
    file: PILOT_ROLLBACK,
    role: 'postgres',
    removed: `to_regprocedure('private.sso_email_approved(uuid,uuid,uuid)') IS NULL
      AND to_regprocedure('private.sso_remove_old_transactions()') IS NULL
      AND to_regprocedure('public.sso_assign_person(uuid,uuid,uuid,uuid,bigint,text)') IS NULL
      AND to_regprocedure('public.sso_approve_email(uuid,uuid,uuid,uuid,bigint,text)') IS NULL
      AND to_regprocedure('public.sso_change_signing_key(uuid,uuid,uuid,text,bigint,text)') IS NULL
      AND to_regprocedure('public.sso_save_saml_client(uuid,uuid,bigint,text,text[],text,text,text,text,boolean,uuid)') IS NOT NULL
      AND pg_get_functiondef('public.sso_signer_confirm_transaction(uuid,uuid,text)'::regprocedure) NOT LIKE '%sso_email_approved%'`,
  },
  {
    file: 'apps/database/rollbacks/20261125073000_sso_signer_transaction_confirmation.rollback.sql',
    role: 'postgres',
    removed: `to_regprocedure('public.sso_signer_confirm_transaction(uuid,uuid,text)') IS NULL
      AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sso_signer')`,
  },
];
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
  throw new Error('Isolated SSO project collision');
const trackedFiles = execFileSync(
  'git',
  [
    'ls-files',
    '--cached',
    '--others',
    '--exclude-standard',
    '-z',
    'apps/database/supabase',
  ],
  { encoding: 'utf8' }
)
  .split('\0')
  .filter(Boolean)
  .sort();
const digest = createHash('sha256');
for (const file of trackedFiles)
  digest.update(file).update('\0').update(readFileSync(file));
console.log(
  `SSO schema snapshot SHA256: ${digest.digest('hex')}; parent commit: ${headSha}`
);
const ports = await chooseAvailablePortBlock(identity);
const metadata = await stageDisposableProject({
  repositoryRoot,
  headSha,
  projectId: identity.projectId,
  basePort: ports.basePort,
  trackedFiles,
  testPath: 'supabase/tests/sso-persistence.sql',
  typegenOutput: 'packages/types/src/supabase.ts',
});
console.log(
  `Isolated database: ${metadata.projectId}; recovery root: ${metadata.disposableRoot}`
);
let binaryPath;
try {
  binaryPath = await ensureSupabaseBinary(
    path.resolve(repositoryRoot, 'apps/database')
  );
} catch (error) {
  await removeDisposableRoot(metadata.disposableRoot);
  throw error;
}
const excluded =
  'gotrue,realtime,storage-api,imgproxy,kong,mailpit,postgrest,postgres-meta,studio,edge-runtime,logflare,vector,supavisor';
const psql = (input) =>
  execFileSync(
    'docker',
    [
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
    ],
    { encoding: 'utf8', input, timeout: 60000, maxBuffer: 4 * 1024 * 1024 }
  );
const rehearseRollbacks = () => {
  for (const { file, removed, role } of ROLLBACK_REHEARSALS) {
    const output = psql(
      `BEGIN;\nSET LOCAL ROLE ${role};\n` +
        `SELECT 'rollback-as:' || current_user || ':' || ` +
        `(SELECT rolsuper FROM pg_roles WHERE rolname = current_user)::text;\n` +
        `${readFileSync(path.join(repositoryRoot, file), 'utf8')}\n` +
        `SELECT 'rollback-removed:' || (${removed})::text;\nROLLBACK;\n`
    ).split('\n');
    if (!output.includes(`rollback-as:${role}:false`))
      throw new Error(
        `Rollback rehearsal did not run as non-superuser ${role}`
      );
    if (!output.includes('rollback-removed:true'))
      throw new Error(`Rollback rehearsal did not remove its objects: ${file}`);
    console.log(`# rollback rehearsal passed as ${role}: ${file}`);
  }
};
const rehearsePilotReapply = () => {
  const read = (file) => readFileSync(path.join(repositoryRoot, file), 'utf8');
  const rehearsal = pilotReadinessRehearsal({
    rollback: `${read(CONFLICT_ROLLBACK)}\n${read(PILOT_ROLLBACK)}`,
    migration: `${read(PILOT_MIGRATION)}\n${read(CONFLICT_MIGRATION)}`,
    role: 'postgres',
  });
  assertRehearsal(psql(rehearsal.sql), rehearsal.checks);
  console.log(
    `# rollback and reapply rehearsal: ${rehearsal.checks.join('; ')}`
  );
};
const runner = async (command, args, cwd) => {
  if (args.includes('test')) {
    for (const testPath of [metadata.testPath, ...ADDITIONAL_TESTS]) {
      const tap = execFileSync(
        'docker',
        [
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
        ],
        {
          encoding: 'utf8',
          input: readFileSync(path.join(metadata.disposableRoot, testPath)),
          timeout: 60000,
          maxBuffer: 4 * 1024 * 1024,
        }
      );
      console.log(`# ${testPath}`);
      console.log(tap);
      assertStrictTap(tap);
    }
    rehearseRollbacks();
    rehearsePilotReapply();
    await runSsoConsumptionRace(metadata);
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
