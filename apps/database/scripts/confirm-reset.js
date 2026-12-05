#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import * as readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { readProjectRef } from './delete-storage-buckets.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const NAMES_MAP_PATH = resolve(
  __dirname,
  '../supabase/.temp/project-names.json'
);
const REFUSAL =
  'Remote reset refused. A human must run it at a real terminal with authorization for the linked project. Agents must not run sbr:reset.';

function projectLabel(projectRef) {
  try {
    const name = JSON.parse(readFileSync(NAMES_MAP_PATH, 'utf8'))[projectRef];
    return name ? projectRef + ' (' + name + ')' : projectRef;
  } catch {
    return projectRef;
  }
}

function confirmReset(projectRef, { input, output }) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input, output, terminal: false });
    rl.once('close', () => resolve(false));
    rl.question(
      'Remote reset for project ' +
        projectLabel(projectRef) +
        '. This deletes hosted storage buckets and resets the database to its seed state.\n' +
        'Enter the displayed project ref to confirm: ',
      (answer) => {
        resolve(answer.trim() === projectRef);
        rl.close();
      }
    );
  });
}

function assertSameLink(projectRef) {
  if (readProjectRef() !== projectRef) {
    throw new Error(
      'Remote reset stopped because the linked project changed after confirmation.'
    );
  }
}

async function main(
  args,
  {
    input = process.stdin,
    stdout = process.stdout,
    output = process.stderr,
  } = {}
) {
  if (args.length !== 1 || args[0] !== '--reset-with-storage') {
    console.error(
      'Use the separately authorized sbr:reset command for a remote reset.'
    );
    return 1;
  }
  if (!input.isTTY || !stdout.isTTY || !output.isTTY) {
    console.error(REFUSAL);
    return 1;
  }

  const projectRef = readProjectRef();
  if (!(await confirmReset(projectRef, { input, output }))) {
    console.error(REFUSAL);
    return 1;
  }
  assertSameLink(projectRef);
  const { ensureSupabaseBinary, runCommand, workspaceDir } =
    await import('./run-supabase.js');
  const binary = await ensureSupabaseBinary();

  assertSameLink(projectRef);
  const cleanup = await runCommand(
    process.execPath,
    [
      resolve(__dirname, 'delete-storage-buckets.js'),
      '--project-ref',
      projectRef,
    ],
    workspaceDir
  );
  if (cleanup.code !== 0) return cleanup.code;

  assertSameLink(projectRef);
  const reset = await runCommand(
    binary,
    ['db', 'reset', '--remote=' + projectRef],
    workspaceDir
  );
  return reset.code;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
