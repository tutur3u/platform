#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  rollbackRoundTrips,
  taskBoardContractFixtures,
} from './task-board-contract-profile.mjs';
import { ensureSupabaseBinary, runCommand } from './run-supabase.js';
import {
  chooseAvailablePortBlock,
  deriveIsolatedIdentity,
  hasProjectCollision,
  removeDisposableRoot,
  runIsolatedLifecycle,
  stageDisposableProject,
} from './run-supabase-isolated.js';

const repositoryRoot = process.cwd();
const headSha = execFileSync('git', ['rev-parse', 'HEAD'], {
  encoding: 'utf8',
}).trim();
const identity = deriveIsolatedIdentity({
  headSha,
  repositoryPath: repositoryRoot,
});
const contractFiles = execFileSync(
  'git',
  [
    'ls-files',
    '-z',
    'apps/database/supabase',
    'apps/database/rollbacks',
    'apps/database/verification',
  ],
  { encoding: 'utf8' }
)
  .split('\0')
  .filter(Boolean);
const trackedFiles = contractFiles.filter((file) =>
  file.startsWith('apps/database/supabase/')
);
const fixtures = taskBoardContractFixtures({
  args: process.argv.slice(2),
  trackedFiles: contractFiles,
  readSource: (file) => readFileSync(path.resolve(repositoryRoot, file)),
});
const roundTrips = process.argv.length > 2 ? rollbackRoundTrips : [];
const functionCatalog = 'apps/database/verification/function-catalog.sql';
console.log(
  `Task board contract profile: ${process.argv[2] ?? 'full-board-sprints'}`
);
const names = execFileSync('docker', ['ps', '-a', '--format', '{{.Names}}'], {
  encoding: 'utf8',
})
  .trim()
  .split('\n');
if (hasProjectCollision(identity.projectId, names))
  throw new Error('Owned isolated project collision');
const ports = await chooseAvailablePortBlock(identity);
const metadata = await stageDisposableProject({
  repositoryRoot,
  headSha,
  projectId: identity.projectId,
  basePort: ports.basePort,
  trackedFiles,
  testPath: `supabase/${fixtures[0]}`,
});
metadata.typegenOutput = 'packages/types/src/supabase.ts';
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
const excluded =
  'gotrue,realtime,storage-api,imgproxy,kong,mailpit,postgrest,postgres-meta,studio,edge-runtime,logflare,vector,supavisor';
const psql = (container, source, args = []) => {
  const target = `/tmp/${path.basename(source)}`;
  execFileSync('docker', ['cp', source, `${container}:${target}`]);
  return execFileSync(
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
      ...args,
      '-f',
      target,
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  );
};
const passesPgTap = (container, file) => {
  const tap = psql(container, file);
  console.log(`SQL fixture: ${path.basename(file)}\n${tap}`);
  const plan = tap.match(/^1\.\.(\d+)$/m);
  const passes = [...tap.matchAll(/^ok (\d+) - /gm)].map((match) =>
    Number(match[1])
  );
  return (
    Boolean(plan) &&
    !/^not ok /m.test(tap) &&
    passes.length === Number(plan[1]) &&
    passes.every((n, i) => n === i + 1)
  );
};
const passesRollbackRoundTrip = (container, files, prerequisite) => {
  const source = (file) => path.resolve(repositoryRoot, file);
  const applied = psql(container, source(functionCatalog));
  // Migrations run as postgres, in one transaction each.
  const asMigration = ['-1', '-c', 'set role postgres'];
  psql(container, source(files.rollback), asMigration);
  if (!passesPgTap(container, source(files.check))) return false;
  // Test the original access contract against its schema, including its
  // default team policy and exact grants, before upgrading it again.
  if (prerequisite && !passesRollbackRoundTrip(container, prerequisite))
    return false;
  psql(container, source(files.migration), asMigration);
  if (psql(container, source(functionCatalog)) !== applied) {
    console.error(`Applied again, ${files.migration} gives other functions`);
    return false;
  }
  return passesPgTap(container, source(files.test));
};
const runner = async (command, args, cwd) => {
  if (args.includes('test')) {
    const container = `supabase_db_${metadata.projectId}`;
    for (const fixture of fixtures) {
      const file = path.resolve(metadata.disposableRoot, 'supabase', fixture);
      if (!passesPgTap(container, file)) return { code: 1 };
    }
    const access = roundTrips.find((files) =>
      files.test.endsWith('/desktop-canary-access.sql')
    );
    for (const files of roundTrips) {
      if (files === access) continue;
      const prerequisite = files.test.endsWith('/desktop-canary-admin.sql')
        ? access
        : undefined;
      if (!passesRollbackRoundTrip(container, files, prerequisite))
        return { code: 1 };
    }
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
