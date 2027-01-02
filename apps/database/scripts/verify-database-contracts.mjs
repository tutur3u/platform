#!/usr/bin/env node
// Usage: node apps/database/scripts/verify-database-contracts.mjs [contract...]
// Runs all contracts of database-contracts.mjs, or only the named ones.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  cleanDatabase,
  contracts,
  runContracts,
} from './database-contracts.mjs';
import { ensureSupabaseBinary, runCommand } from './run-supabase.js';
import {
  chooseAvailablePortBlock,
  deriveIsolatedIdentity,
  hasProjectCollision,
  listDockerContainerNames,
  removeDisposableRoot,
  runIsolatedLifecycle,
  stageDisposableProject,
} from './run-supabase-isolated.js';

const EXCLUDED =
  'gotrue,realtime,storage-api,imgproxy,kong,mailpit,postgrest,postgres-meta,studio,edge-runtime,logflare,vector,supavisor';

const requested = process.argv.slice(2);
const unknown = requested.filter((id) => !Object.hasOwn(contracts, id));
if (unknown.length) throw new Error(`Unknown contract: ${unknown.join(', ')}`);
const ids = requested.length ? requested : Object.keys(contracts);

const repositoryRoot = process.cwd();
const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const headSha = git('rev-parse', 'HEAD').trim();
const files = git(
  'ls-files',
  '-z',
  'apps/database/supabase',
  'apps/database/rollbacks',
  'apps/database/verification'
)
  .split('\0')
  .filter(Boolean);
const trackedFiles = files.filter((file) =>
  file.startsWith('apps/database/supabase/')
);
const identity = deriveIsolatedIdentity({
  headSha,
  repositoryPath: repositoryRoot,
});
if (hasProjectCollision(identity.projectId, listDockerContainerNames()))
  throw new Error('Owned isolated project collision');
const { basePort } = await chooseAvailablePortBlock(identity);
const metadata = await stageDisposableProject({
  repositoryRoot,
  headSha,
  projectId: identity.projectId,
  basePort,
  trackedFiles,
  typegenOutput: process.env.CONTRACT_SKIP_TYPES
    ? null
    : 'packages/types/src/supabase.ts',
});
console.log(
  `Exact source: ${headSha}; isolated project: ${metadata.projectId}`
);

let binaryPath;
try {
  for (const file of trackedFiles) {
    if (file.endsWith('/supabase/config.toml')) continue;
    const staged = path.resolve(
      metadata.disposableRoot,
      file.replace('apps/database/', '')
    );
    if (!readFileSync(file).equals(readFileSync(staged)))
      throw new Error(`Isolated source snapshot mismatch: ${file}`);
  }
  binaryPath = await ensureSupabaseBinary(
    path.resolve(repositoryRoot, 'apps/database')
  );
} catch (error) {
  await removeDisposableRoot(metadata.disposableRoot);
  throw error;
}

// The workflow shows each contract as its own step from these files. A missing
// file means that the contract did not pass.
const output = process.env.CONTRACT_RESULTS;
if (output) mkdirSync(output, { recursive: true });
function report(id, { passed, log }) {
  const line = `${contracts[id].name}: ${passed ? 'passed' : 'FAILED'}`;
  console.log(`${log}\n${line}`);
  if (!output) return;
  writeFileSync(path.join(output, `${id}.log`), `${log}\n`);
  writeFileSync(path.join(output, id), passed ? 'passed' : 'failed');
}

async function test() {
  const database = await cleanDatabase({ projectId: metadata.projectId });
  try {
    const results = await runContracts({
      database,
      directory: metadata.disposableRoot,
      files,
      ids,
      report,
      repositoryRoot,
    });
    // Types come from the schema alone, not from what a contract left behind.
    await database.restore();
    return { code: ids.every((id) => results[id]?.passed) ? 0 : 1 };
  } finally {
    // The volume copy is free of the container, so it can go at once.
    database.remove();
  }
}

process.exitCode = await runIsolatedLifecycle({
  binaryPath,
  metadata,
  runner: (command, args, cwd) =>
    args.includes('test')
      ? test()
      : runCommand(
          command,
          args.includes('start') ? [...args, '--exclude', EXCLUDED] : args,
          cwd,
          { stdio: 'inherit' }
        ),
});
