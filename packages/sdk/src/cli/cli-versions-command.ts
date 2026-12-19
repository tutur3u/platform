import { join } from 'node:path';
import type { FlagValue } from './args';
import {
  activateRelease,
  cliStore,
  currentVersion,
  installRelease,
  listReleases,
  pruneReleases,
  releaseEntry,
  runsFromStore,
} from './cli-versions';
import { refreshGuardAfterUpgrade } from './git-guard-upgrade';
import { compareVersions } from './update';
import { upgradeCli } from './upgrade';

export const cliVersionActions = ['install', 'activate', 'list', 'prune'];

// `ttr upgrade` alone moves the side-by-side store to the latest release when
// one is active (~/.tuturuuu/cli/current), because that store is what the
// launchers run. Without an active store it keeps the legacy in-place Bun
// global upgrade. An unknown subcommand must never fall through to either.
export async function runUpgrade(
  action: string | undefined,
  args: string[],
  json: boolean,
  keep?: unknown,
  flags: Record<string, FlagValue> = {}
) {
  if (action && !cliVersionActions.includes(action))
    throw new Error(
      `Unknown upgrade action "${action}". Usage: ttr upgrade [install|activate|list|prune].`
    );
  const usage =
    'Usage: ttr upgrade [install [version]|activate <version>|list [--json]|prune --keep <n>]';
  const allowedFlags = action
    ? ['json', 'no-update-check', ...(action === 'prune' ? ['keep'] : [])]
    : ['no-update-check'];
  const invalidFlag = Object.keys(flags).find(
    (key) => !allowedFlags.includes(key)
  );
  if (
    invalidFlag ||
    ('json' in flags && flags.json !== true) ||
    ('no-update-check' in flags && flags['no-update-check'] !== true) ||
    args.length > (action === 'install' || action === 'activate' ? 1 : 0) ||
    (!action && (json || keep !== undefined))
  )
    throw new Error(
      `Unsupported upgrade arguments${invalidFlag ? `: --${invalidFlag}` : ''}. ${usage}`
    );
  if (!action) {
    const current = await currentVersion(cliStore());
    return current ? upgradeActiveStore(current) : upgradeCli();
  }
  return runCliVersionsCommand(action, args, json, keep);
}

/**
 * Bare `ttr upgrade` with an active side-by-side store: install the latest
 * verified release next to the current one, then activate it. It never runs
 * `bun i -g`, which relinks every global package's binaries and fails on any
 * unrelated conflict, and which never moved the store's `current` anyway.
 * A registry `latest` that is not newer than the current release (a dev
 * build is current, or a prerelease was tagged `latest`) is installed but not
 * activated, and activation is conditional on `current` not having changed
 * meanwhile, so the command never downgrades.
 */
async function upgradeActiveStore(current: string) {
  process.stdout.write(
    `Upgrading the side-by-side Tuturuuu CLI (current: ${current})...\n`
  );
  const installed = await installRelease({ spec: 'latest' });
  const version = installed.release.version;
  if (version === current) {
    process.stdout.write(
      `Already on the latest release, tuturuuu@${current}.\n`
    );
  } else if (!isNewerRelease(version, current)) {
    process.stdout.write(
      `The registry's latest release, tuturuuu@${version}, is not newer than the current tuturuuu@${current}; nothing was activated. Use ttr upgrade activate ${version} to switch to it deliberately.\n`
    );
  } else {
    const result = await activateRelease({ version, expectCurrent: current });
    refreshGuardAfterUpgrade(
      releaseEntry(join(cliStore(), 'versions', result.release.version))
    );
    const previous = result.previous ?? current;
    process.stdout.write(
      `Activated tuturuuu@${result.release.version} (previous: ${previous})${result.shims ? '; resource shims now run it' : ''}.\nRoll back with: ttr upgrade activate ${previous}\n`
    );
  }
  if (!runsFromStore())
    process.stdout.write(
      `Note: this ttr (${process.argv[1] ?? 'unknown entry'}) runs outside the side-by-side store, which is what ~/.tuturuuu/cli/bin runs. A globally installed tuturuuu package was left unchanged; update it with bun i -g tuturuuu if you still use it.\n`
    );
}

/** Stable over a same-core prerelease counts; a prerelease over a stable does not. */
function isNewerRelease(candidate: string, current: string) {
  const order = compareVersions(candidate, current);
  if (order !== 0) return order > 0;
  return !candidate.includes('-') && current.includes('-');
}

export async function runCliVersionsCommand(
  action: string,
  args: string[],
  json: boolean,
  keep?: unknown
) {
  const write = (value: unknown, text: string) =>
    process.stdout.write(json ? `${JSON.stringify(value, null, 2)}\n` : text);
  if (action === 'install') {
    const result = await installRelease({ spec: args[0] ?? 'latest' });
    write(
      result,
      `${result.reused ? 'Already installed' : 'Installed'} tuturuuu@${result.release.version} at ${result.path} (${result.release.files} files, ${result.release.integrity}).\nActivate it with: ttr upgrade activate ${result.release.version}\n`
    );
    return;
  }
  if (action === 'activate') {
    if (!args[0]) throw new Error('Use ttr upgrade activate <version>.');
    const result = await activateRelease({ version: args[0] });
    refreshGuardAfterUpgrade(
      releaseEntry(join(cliStore(), 'versions', result.release.version))
    );
    write(
      result,
      `Activated tuturuuu@${result.release.version}${result.previous ? ` (previous: ${result.previous})` : ''}${result.shims ? '; resource shims now run it' : ''}.\nLaunchers: ${cliStore()}/bin\n`
    );
    return;
  }
  if (action === 'list') {
    const releases = await listReleases();
    write(
      releases,
      releases.length
        ? `${releases
            .map(
              (entry) =>
                `${entry.current ? '*' : ' '} ${entry.version}${entry.previous ? ' (previous)' : ''}${entry.verified ? '' : ' (does not verify)'}`
            )
            .join('\n')}\n`
        : 'No side-by-side releases installed.\n'
    );
    return;
  }
  if (action === 'prune') {
    const removed = await pruneReleases({
      keep: typeof keep === 'string' ? Number(keep) : Number.NaN,
    });
    write(
      { removed },
      removed.length
        ? `Removed ${removed.join(', ')}.\n`
        : 'Nothing to prune.\n'
    );
  }
}
