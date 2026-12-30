import { parseHttpUrl } from '../../logic/shared/url';
import type { AboutAppVersionInfo, AboutLinkItem } from './restTypes';

/**
 * Formats installed version and build number matching Flutter `_formatVersionLabel`:
 * `"1.4.0 (42)"`, `"1.4.0"` when buildNumber is empty, or `"..."` when unavailable.
 */
export function formatAppVersionLabel(
  appVersion: AboutAppVersionInfo | null | undefined
): string {
  if (!appVersion) return '...';
  const version = appVersion.version.trim();
  if (version.length === 0) return '...';
  const buildNumber = appVersion.buildNumber?.trim() ?? '';
  if (buildNumber.length === 0) return version;
  return `${version} (${buildNumber})`;
}

/**
 * Validates that a URL is an absolute `https://` address using the shared URL parser.
 */
export function validateHttpsAboutUrl(
  raw: string | null | undefined
): string | null {
  const parsed = parseHttpUrl(raw);
  if (!parsed || parsed.scheme !== 'https') {
    return null;
  }
  return parsed.href;
}

/**
 * Keeps only links with a non-empty label and a checked `https://` address.
 */
export function filterSafeAboutLinks(
  links: readonly AboutLinkItem[] | undefined
): readonly AboutLinkItem[] {
  if (!links || links.length === 0) return [];
  const safe: AboutLinkItem[] = [];
  for (const link of links) {
    const label = link.label.trim();
    const checkedUrl = validateHttpsAboutUrl(link.url);
    if (label.length > 0 && checkedUrl !== null) {
      safe.push({
        id: link.id,
        label,
        url: checkedUrl,
        subtitle: link.subtitle?.trim() || undefined,
      });
    }
  }
  return safe;
}
