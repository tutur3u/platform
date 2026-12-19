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
 * An older registry `latest` (for example, a dev build is current) is
 * installed but not activated, so the command never downgrades.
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
    return;
  }
  if (compareVersions(version, current) < 0) {
    process.stdout.write(
      `The registry's latest release, tuturuuu@${version}, is older than the current tuturuuu@${current}; nothing was activated. Use ttr upgrade activate ${version} to switch to it deliberately.\n`
    );
    return;
  }
  const result = await activateRelease({ version });
  refreshGuardAfterUpgrade(
    releaseEntry(join(cliStore(), 'versions', result.release.version))
  );
  process.stdout.write(
    `Activated tuturuuu@${result.release.version} (previous: ${result.previous ?? current})${result.shims ? '; resource shims now run it' : ''}.\nRoll back with: ttr upgrade activate ${current}\n`
  );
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
