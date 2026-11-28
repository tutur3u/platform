import 'server-only';
import { TUTURUUU_PLATFORM_VERSION } from '@tuturuuu/utils/platform-release';
import type { ReleaseVersion } from '@/lib/download-platform';
import { getWebPlatformReleaseInfo } from '@/lib/platform-release-runtime';

const COMMIT = /^[0-9a-f]{7,40}$/i;

// The deployed web build: the shared platform version plus the short commit
// it was built from. Local and unstamped builds carry the placeholder
// `local`, which shows as a version without a build.
export function toWebRelease(info: {
  version: string;
  shortCommitHash: string;
}): ReleaseVersion {
  return {
    version: info.version,
    build: COMMIT.test(info.shortCommitHash)
      ? info.shortCommitHash.toLowerCase()
      : null,
  };
}

export function getWebRelease(): ReleaseVersion {
  try {
    return toWebRelease(getWebPlatformReleaseInfo('web'));
  } catch {
    // Runtime metadata is optional; the version alone still renders.
    return { version: TUTURUUU_PLATFORM_VERSION, build: null };
  }
}
