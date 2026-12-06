import { extname } from 'node:path/posix';
import { docsSafetyErrors } from '../../../../scripts/docs-audit.js';
import { decodeWikiHrefPass } from '../../src/safety';
import { safeWikiRenderHref } from '../../src/source/hrefs';
import { extractWikiLinks } from '../../src/source/wikilinks';
import type { DocsPage, Inventory } from './inventory';

const docsOrigin = 'https://docs.tuturuuu.com';
const docsHost = new URL(docsOrigin).hostname;
const assetSuffix =
  /\.(?:png|jpe?g|gif|webp|svg|ico|avif|mp4|webm|pdf|zip|woff2?)$/i;
const targetSyntax = /[[\]|\x00-\x1f\x7f`]/;
const encodedByte = /%[a-f0-9]{2}/i;

export type Asset = {
  href: string;
  alt: string;
  extension: string;
  bytes?: number;
  sha256?: string;
};

export type Edge = { target: DocsPage; anchor?: string };

export function scanDestination(href: string) {
  let value = href;
  for (let pass = 0; pass < 8; pass++) {
    if (docsSafetyErrors(value, 'destination').length)
      throw new Error('Destination failed docs safety scan');
    if (!encodedByte.test(value)) return;
    const next = decodeWikiHrefPass(value, pass, () => {
      throw new Error('Unsafe destination encoding');
    });
    if (next === value) return;
    value = next;
  }
  throw new Error('Destination has excessive encoding depth');
}

export function createLinkResolver(
  inventory: Inventory,
  page: DocsPage,
  available: ReadonlySet<string>,
  anchorIndex: ReadonlyMap<string, Set<string>> | undefined,
  allowPlainText: boolean,
  readAsset: Inventory['asset']
) {
  const edges: Edge[] = [];
  const assets: Asset[] = [];
  const blockers = new Set<string>();
  const fallback = new Set<string>();

  function missing(reason: string, requireReview = false) {
    if (allowPlainText && !requireReview) fallback.add(reason);
    else blockers.add(reason);
    return null;
  }

  function findRoute(path: string) {
    const route = path.replace(/^\/+|\/+$/g, '').replace(/\.mdx?$/, '');
    const localeless = route.replace(/^(?:en|vi)\//, '');
    let next =
      inventory.pages.has(route) || inventory.redirects.has(route)
        ? route
        : localeless;
    const seen = new Set<string>();
    while (inventory.redirects.has(next)) {
      if (seen.has(next)) throw new Error('Docs redirect loop');
      seen.add(next);
      next = inventory.redirects.get(next)!;
    }
    return inventory.pages.get(next) ?? inventory.pages.get(`${next}/index`);
  }

  function resolve(href: string, label: string, kind: 'link' | 'asset') {
    if (!href || /[\\\s\x00-\x1f\x7f]/.test(href) || href.startsWith('//'))
      throw new Error('Unsupported destination URL');
    scanDestination(href);

    const url = new URL(href, `${docsOrigin}/${page.route}`);
    if (
      url.username ||
      url.password ||
      (url.protocol !== 'https:' && url.protocol !== 'mailto:')
    )
      throw new Error('Unsupported destination URL');
    if (
      url.protocol === 'mailto:' &&
      (kind === 'asset' || /%0[ad]/i.test(href))
    )
      throw new Error('Unsupported mail destination');
    const hostname = url.hostname.replace(/\.$/, '');
    const docs = hostname === docsHost;
    if (docs && (url.port || /%(?:2f|5c|25)/i.test(url.pathname)))
      throw new Error('Unsupported docs URL encoding');

    const path = decodeURIComponent(url.pathname);
    scanDestination(url.href);
    const repoDocsRoute =
      hostname === 'github.com'
        ? /^\/tutur3u\/platform\/blob\/[^/]+\/apps\/docs\/(.+)$/.exec(path)?.[1]
        : undefined;
    const isAsset = kind === 'asset' || (docs && assetSuffix.test(path));
    if (isAsset) {
      if (url.protocol !== 'https:') throw new Error('Unsupported asset URL');
      const route = path.replace(/^\/+/, '');
      const local = docs ? readAsset(route) : undefined;
      if (docs && !local)
        throw new Error('Asset is absent from the pinned docs tree');
      const external = docs
        ? `${docsOrigin}${url.pathname}${url.search}${url.hash}`
        : url.href;
      if (!safeWikiRenderHref(external))
        throw new Error('Unsupported rendered asset URL');
      assets.push({
        href: external,
        alt: label,
        extension: extname(path),
        ...local,
      });
      return { href: external };
    }

    if (!docs && !repoDocsRoute) {
      if (
        /^(?:www\.)?tuturuuu\.com$/.test(hostname) &&
        /(?:^|\/)wiki(?:\/|$)/i.test(path)
      )
        throw new Error('External Wiki URL bypasses the import manifest');
      if (!safeWikiRenderHref(url.href))
        throw new Error('Unsupported rendered link URL');
      return { href: url.href };
    }

    const target = findRoute(repoDocsRoute ?? path);
    if (!target)
      return missing(`Unresolved docs route: ${repoDocsRoute ?? path}`, true);
    if (target.reason === 'Held by classification')
      return missing(`Held docs destination: ${target.sourcePath}`, true);
    if (
      page.space === 'public-docs' &&
      (target.classification !== 'A' || /^build(?:\/|$)/.test(target.route))
    )
      return missing(`Held docs destination: ${target.sourcePath}`, true);
    if (page.space === 'platform-docs' && target.space === 'developer-docs')
      return missing(`Restricted docs destination: ${target.sourcePath}`, true);
    if (
      !target.space ||
      (page.space === 'public-docs' && target.space !== 'public-docs') ||
      !available.has(target.route)
    )
      return missing(`Unavailable docs destination: ${target.sourcePath}`);
    if (url.search)
      return missing(`Docs query requires review: ${target.sourcePath}`);
    const fragment = decodeURIComponent(url.hash.slice(1));
    const anchor = fragment ? `wiki-heading-${fragment}` : undefined;
    if (anchor && anchorIndex && !anchorIndex.get(target.route)?.has(anchor))
      return missing(
        `Unresolved heading in docs destination: ${target.sourcePath}`,
        true
      );
    const address = `${target.space}:${target.path}${fragment ? `#${fragment}` : ''}`;
    if (targetSyntax.test(label) || targetSyntax.test(address))
      return missing(`Unrepresentable Wiki link: ${target.sourcePath}`);
    const wikilink = `[[${address}|${label}]]`;
    const [parsed] = extractWikiLinks(wikilink);
    if (
      !parsed ||
      parsed.space !== target.space ||
      parsed.path !== target.path ||
      (parsed.fragment ?? '') !== fragment ||
      parsed.label !== label
    )
      return missing(`Unrepresentable Wiki link: ${target.sourcePath}`);
    edges.push({ target, anchor });
    return { wikilink };
  }

  return { resolve, edges, assets, blockers, fallback };
}
