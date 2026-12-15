import { appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const DESKTOP_PLATFORMS = {
  windows: { runner: 'windows-latest', name: 'Tuturuuu-windows-x64-setup.exe' },
  macos: { runner: 'macos-latest', name: 'Tuturuuu-macos-universal.dmg' },
  linux: { runner: 'ubuntu-24.04', name: 'Tuturuuu-linux-x64.deb' },
};

export function parsePlatforms(value = 'windows,macos,linux') {
  const platforms = value.split(',');
  if (
    !platforms.length ||
    new Set(platforms).size !== platforms.length ||
    platforms.some((platform) => !Object.hasOwn(DESKTOP_PLATFORMS, platform))
  ) {
    throw new Error(
      'Desktop platforms must be a unique, nonempty allowlisted set'
    );
  }
  return platforms;
}

// The main dispatch is approved only for direct macOS distribution. Keep
// the configured allowlist authoritative even when it excludes the Mac.
export function directMacosPlatforms(value) {
  if (!parsePlatforms(value).includes('macos'))
    throw new Error('macOS is excluded by DESKTOP_BETA_PLATFORMS');
  return ['macos'];
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const selected = process.env.DESKTOP_BETA_PLATFORMS || undefined;
  const platforms = process.argv.includes('--macos-only')
    ? directMacosPlatforms(selected)
    : parsePlatforms(selected);
  const matrix = {
    include: platforms.map((platform) => ({
      platform,
      runner: DESKTOP_PLATFORMS[platform].runner,
    })),
  };
  await appendFile(
    process.env.GITHUB_OUTPUT,
    `platforms=${platforms.join(',')}\nmatrix=${JSON.stringify(matrix)}\n`
  );
}
