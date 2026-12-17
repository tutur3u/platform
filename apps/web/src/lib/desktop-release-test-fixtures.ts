import { vi } from 'vitest';
import { DESKTOP_PACKAGES, type DesktopPlatform } from './desktop-downloads';

export const BROKEN = 'desktop-v0.27.58-1000040';
export const OLDER = 'desktop-v0.27.58-1000036';
export const NEWER = 'desktop-v0.27.59-1000041';
export const base = 'https://github.com/tutur3u/platform/releases';
export const api = 'https://api.github.com/repos/tutur3u/platform/releases';
export const ALL = ['macos', 'windows', 'linux'] as const;

export const DMG = 'c'.repeat(64);
export const marker = (tag: string, sha256 = DMG) =>
  `<!-- tuturuuu-desktop-macos-installed ${JSON.stringify({ tag, sha256 })} -->`;

export function release(
  tag: string,
  platforms: readonly DesktopPlatform[] = ALL,
  body?: string
) {
  return {
    tag_name: tag,
    ...(body === undefined ? {} : { body }),
    draft: false,
    prerelease: true,
    html_url: `${base}/tag/${tag}`,
    assets: platforms.map((platform) => {
      const { name }: { name: string } = DESKTOP_PACKAGES[platform];
      return {
        name,
        state: 'uploaded',
        size: 12345,
        digest: `sha256:${platform === 'macos' ? DMG : 'a'.repeat(64)}`,
        browser_download_url: `${base}/download/${tag}/${name}`,
      };
    }),
  };
}

export const platforms = (
  value: { downloads: { platform: string }[] } | null
) => value?.downloads.map((download) => download.platform).sort();

export function stubEdgeCache() {
  const cache = {
    match: vi.fn(async (): Promise<Response | undefined> => undefined),
    put: vi.fn(async () => undefined),
    delete: vi.fn(async () => true),
  };
  vi.stubGlobal('caches', { open: vi.fn(async () => cache) });
  return cache;
}

export function stubStoredCache() {
  let stored: Response | undefined;
  vi.stubGlobal('caches', {
    open: async () => ({
      match: async () => stored?.clone(),
      put: async (_: string, response: Response) => {
        stored = response.clone();
      },
      delete: async () => {
        stored = undefined;
        return true;
      },
    }),
  });
}

export function stubFetch(responses: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      responses[url] === undefined
        ? new Response(null, { status: 503 })
        : Response.json(responses[url])
    )
  );
}
