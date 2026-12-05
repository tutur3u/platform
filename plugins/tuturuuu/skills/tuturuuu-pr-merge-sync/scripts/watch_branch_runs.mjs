#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The standalone skill package carries the same module without the checkout.
const checkoutListing = new URL(
  '../../../../../scripts/ci/commit-run-listing.mjs',
  import.meta.url
);
export const {
  evaluateRunState,
  failedRuns,
  getRuns,
  listCommitRuns,
  pendingRuns,
  runState,
  summarizeRuns,
} = await import(
  existsSync(checkoutListing)
    ? checkoutListing.href
    : './standalone-commit-run-listing.mjs'
);

const DEFAULT_INTERVAL_SECONDS = 120;
const DEFAULT_TIMEOUT_SECONDS = 30;

export function parseArgs(argv = process.argv.slice(2)) {
  const options = {
    branch: '',
    commit: '',
    intervalSeconds: DEFAULT_INTERVAL_SECONDS,
    once: false,
    repo: '',
    timeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--once') {
      options.once = true;
      continue;
    }

    const value = argv[index + 1];
    if (arg === '--repo') {
      options.repo = requireValue(arg, value);
      index += 1;
      continue;
    }
    if (arg === '--branch') {
      options.branch = requireValue(arg, value);
      index += 1;
      continue;
    }
    if (arg === '--commit') {
      options.commit = requireValue(arg, value);
      index += 1;
      continue;
    }
    if (arg === '--interval-seconds') {
      options.intervalSeconds = parsePositiveNumber(arg, value);
      index += 1;
      continue;
    }
    if (arg === '--timeout-seconds') {
      options.timeoutSeconds = parsePositiveNumber(arg, value);
      index += 1;
      continue;
    }

    throw new Error(`Unknown argument: ${arg}`);
  }

  if (!options.repo) throw new Error('Missing --repo owner/name.');
  if (!options.branch) throw new Error('Missing --branch name.');
  if (!options.commit) throw new Error('Missing --commit sha.');

  return options;
}

export function parsePositiveNumber(name, value) {
  const rawValue = requireValue(name, value);
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive number.`);
  }
  return parsed;
}

export function requireValue(name, value) {
  if (!value || value.startsWith('--')) {
    throw new Error(`Missing value for ${name}.`);
  }
  return value;
}

export function createRunner(timeoutSeconds) {
  return (command, args) =>
    execFileSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutSeconds * 1000,
    });
}

export async function watchBranchRuns(options) {
  const run = createRunner(options.timeoutSeconds);
  const intervalMs = options.intervalSeconds * 1000;
  let lastSummary = '';

  for (;;) {
    const { complete, runs } = listCommitRuns(run, options);
    const state = evaluateRunState(runs, options);
    if (!complete) {
      state.ready = false;
      state.summary += ' | listing=incomplete';
    }

    if (state.summary !== lastSummary) {
      console.log(`${new Date().toISOString()} ${state.summary}`);
      lastSummary = state.summary;
    }

    if (state.failures.length > 0) {
      console.log('Failures:');
      for (const run of state.failures) {
        console.log(`- ${run.workflowName} ${run.conclusion} ${run.url}`);
      }
      return 2;
    }

    if (state.ready) {
      console.log(
        `${new Date().toISOString()} ${options.branch} checks are clean`
      );
      return 0;
    }

    if (options.once) return 1;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

async function main() {
  try {
    const options = parseArgs();
    process.exitCode = await watchBranchRuns(options);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
