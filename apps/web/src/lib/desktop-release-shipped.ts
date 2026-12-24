import 'server-only';
import shipped from '@/data/desktop-release-status.json';
import { parseReleaseStatus } from './app-release-status';
import { isDesktopPlatformHeld } from './desktop-download-holds';
import type { DesktopRelease } from './desktop-downloads';
import { compareDesktopReleaseTags } from './desktop-release-assets';

/**
 * The desktop packages that ship with this version of the website. A new
 * version, or a location without a saved copy, starts from them when GitHub
 * cannot be read in time. See scripts/app-version/update-release-lists.mjs.
 *
 * A macOS package can be withdrawn after this copy was made, so the copy never
 * offers one. That takes a current status or a copy saved within the hour.
 */
export function readShippedDesktopRelease(
  status: unknown = shipped
): DesktopRelease | null {
  const release = parseReleaseStatus('desktop', status)?.desktopRelease;
  const downloads = (release?.downloads ?? []).filter(
    ({ platform }) => !isDesktopPlatformHeld(platform)
  );
  const [newest] = [...downloads].sort((a, b) =>
    compareDesktopReleaseTags(b.tag, a.tag)
  );
  return newest ? { tag: newest.tag, url: newest.releaseUrl, downloads } : null;
}
