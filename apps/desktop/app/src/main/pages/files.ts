import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

/**
 * The private address of the app's own pages. It is another one than that of
 * the planner, because the planner's may be read from any origin.
 */
export const PAGES_SCHEME = 'tuturuuu-pages';
export const PAGES_ORIGIN = `${PAGES_SCHEME}://app`;
/** A click on a link to it opens Lumen's own page. Nothing is served there. */
export const OLD_PAGE = `${PAGES_ORIGIN}/old`;

export const POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  "connect-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "media-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

const PROJECT = /^\/project\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

/**
 * Which project an address of ours shows: null for the main one, undefined if
 * it is no page at all. What stands behind # belongs to the page.
 */
export function projectAt(address: string): string | null | undefined {
  const [plain = ''] = address.split('#', 1);
  if (!plain.startsWith(`${PAGES_ORIGIN}/`)) return undefined;
  const path = plain.slice(PAGES_ORIGIN.length);
  return path === '/' ? null : PROJECT.exec(path)?.[1];
}

export type List = Record<string, { file: string; type: string }>;
const BUILT = new URL('../../pages/', import.meta.url);

/** The apps that have a page here, or null in an app without the pages. */
export function pagesHere(): string[] | null {
  try {
    const list: unknown = JSON.parse(
      readFileSync(new URL('apps.json', BUILT), 'utf8')
    );
    return Array.isArray(list)
      ? list.filter((app) => typeof app === 'string')
      : null;
  } catch {
    return null;
  }
}

/** What stands behind # in an address of ours, such as `/settings`. */
export function placeIn(address: string): string {
  const [, behind = ''] = address.split('#', 2);
  return behind.split('?', 1)[0] ?? '';
}

/**
 * Separate documents load the same packaged code, styles and fonts. Keep
 * only their immutable bytes between visits. The manifest is still checked
 * for every request and each response has its own body.
 */
function shellFiles(read: (file: string) => Promise<Uint8Array>) {
  const files = new Map<string, Uint8Array>();
  let room = 8 * 1024 * 1024;
  return async (file: string) => {
    if (!/^assets\/[\w.-]+\.(?:css|js|woff2?)$/.test(file)) return read(file);
    const known = files.get(file);
    if (known) return known;
    const bytes = await read(file);
    // Two documents may finish reading the same file together.
    if (files.size < 128 && bytes.byteLength <= room && !files.has(file)) {
      files.set(file, bytes);
      room -= bytes.byteLength;
    }
    return bytes;
  };
}

/** Answers from the list that the build wrote, and from nothing else. */
export function pageFiles(
  read: (file: string) => Promise<Uint8Array> = (file) =>
    readFile(new URL(file, BUILT))
): (address: string) => Promise<Response> {
  const load = shellFiles(read);
  let list: Promise<List> | null = null;
  const headers = {
    'content-security-policy': POLICY,
    'x-content-type-options': 'nosniff',
    'x-dns-prefetch-control': 'off',
    'referrer-policy': 'no-referrer',
    'cache-control': 'no-store',
  };
  const nothing = () => new Response(null, { status: 404, headers });
  return async (address) => {
    try {
      list ??= read('list.json').then(
        (text) => JSON.parse(Buffer.from(text).toString('utf8')) as List
      );
      const isPage = projectAt(address) !== undefined;
      const [plain = ''] = address.split(/[?#]/, 1);
      const path = isPage ? '/' : plain.slice(PAGES_ORIGIN.length);
      const files = await list;
      const found =
        plain.startsWith(`${PAGES_ORIGIN}/`) && Object.hasOwn(files, path)
          ? files[path]
          : undefined;
      if (!found) return nothing();
      return new Response(new Uint8Array(await load(found.file)), {
        headers: { ...headers, 'content-type': found.type },
      });
    } catch {
      // The error would name a folder of this computer.
      return nothing();
    }
  };
}
