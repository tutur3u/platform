#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_QUIET_MINUTES,
  evaluatePrState,
  getPr,
  getRateLimit,
  getThreadCounts,
} from './standalone-release-pr-review.mjs';

export * from './standalone-release-pr-review.mjs';

const DEFAULT_INTERVAL_SECONDS = 120;
const DEFAULT_TIMEOUT_SECONDS = 30;

export function parseArgs(argv = process.argv.slice(2)) {
  const options = {
    intervalSeconds: DEFAULT_INTERVAL_SECONDS,
    once: false,
    pr: '',
    quietMinutes: DEFAULT_QUIET_MINUTES,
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
    if (arg === '--pr') {
      options.pr = requireValue(arg, value);
      index += 1;
      continue;
    }
    if (arg === '--quiet-minutes') {
      options.quietMinutes = parsePositiveNumber(arg, value);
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

  if (!options.repo) {
    throw new Error('Missing --repo owner/name.');
  }
  if (!options.pr) {
    throw new Error('Missing --pr number.');
  }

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

export async function watchPrReady(options, { now = () => Date.now() } = {}) {
  const run = createRunner(options.timeoutSeconds);
  const intervalMs = options.intervalSeconds * 1000;
  const quietMs = options.quietMinutes * 60 * 1000;
  let lastSummary = '';

  const rateLimit = getRateLimit(run);
  console.log(
    `${new Date().toISOString()} rateLimit core=${rateLimit.core ?? 'unknown'} graphql=${rateLimit.graphql ?? 'unknown'}`
  );

  for (;;) {
    const prData = getPr(run, options);
    const threadCounts = getThreadCounts(run, options);
    const state = evaluatePrState(prData, threadCounts, now(), quietMs);

    if (state.summary !== lastSummary) {
      console.log(`${new Date().toISOString()} ${state.summary}`);
      lastSummary = state.summary;
    }

    if (state.failures.length > 0) {
      console.log('Failures:');
      for (const check of state.failures) {
        console.log(`- ${check.name} ${check.conclusion} ${check.detailsUrl}`);
      }
      return 2;
    }

    if (state.activeThreads > 0) {
      console.log(`Active unresolved threads: ${state.activeThreads}`);
      return 3;
    }

    if (state.ready) {
      console.log(
        `${new Date().toISOString()} PR is quiet and checks are clean`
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
    process.exitCode = await watchPrReady(options);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
