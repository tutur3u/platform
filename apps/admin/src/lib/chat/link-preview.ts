import 'server-only';

import {
  fetchPublicUrl,
  type PinnedPublicFetch,
  type PublicFetchDependencies,
  type PublicHostResolver,
  type PublicUrlValidation,
  resolvePublicUrlRecords,
} from '@tuturuuu/utils/public-fetch/server';
import { isPrivateOrReservedIp } from '@tuturuuu/utils/public-url-policy';

const MAX_HTML_BYTES = 256 * 1024;
const PREVIEW_TIMEOUT_MS = 3500;

type PreviewHeaders = Record<string, string>;
export type PreviewFetch = PinnedPublicFetch<PreviewHeaders>;
export type PreviewResolver = PublicHostResolver;
export type PreviewFetchDependencies = PublicFetchDependencies<PreviewHeaders>;

const PREVIEW_VALIDATION: PublicUrlValidation = {
  blockPlatformHosts: true,
  allowedPlatformHostnames: [
    'tuturuuu.com',
    'www.tuturuuu.com',
    'docs.tuturuuu.com',
    'ttr.gg',
    'www.ttr.gg',
  ],
  literalIpOptions: { allowMappedPublicIpv4: true },
  resolvedIpOptions: { allowMappedPublicIpv4: true },
  errors: {
    scheme: 'preview_url_scheme_forbidden',
    credentials: 'preview_url_credentials_forbidden',
    port: 'preview_url_port_forbidden',
    host: 'preview_url_host_forbidden',
    dns: 'preview_url_network_forbidden',
  },
};

export interface ChatLinkPreviewResult {
  description: string | null;
  imageUrl: string | null;
  siteName: string | null;
  title: string | null;
  url: string;
}

export function normalizeChatPreviewUrl(value: string) {
  const url = new URL(value);
  url.hash = '';
  return url.toString();
}

export async function fetchChatLinkPreview(
  inputUrl: string
): Promise<ChatLinkPreviewResult> {
  return fetchChatLinkPreviewWithDependencies(inputUrl, {});
}

export async function fetchChatLinkPreviewWithDependencies(
  inputUrl: string,
  dependencies: PreviewFetchDependencies
): Promise<ChatLinkPreviewResult> {
  const { bytes, finalUrl, headers } = await fetchPublicUrl(inputUrl, {
    validation: PREVIEW_VALIDATION,
    dependencies,
    cache: 'no-store',
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'User-Agent': 'Tuturuuu-Chat-LinkPreview/1.0',
    },
    maxRedirects: 2,
    maxBytes: MAX_HTML_BYTES,
    timeoutMs: PREVIEW_TIMEOUT_MS,
    stripFragment: true,
    truncate: true,
    redirectError: 'preview_redirect_limit',
    statusError: (status) => `preview_fetch_failed:${status}`,
    readBody: isHtmlResponse,
  });

  if (!isHtmlResponse(headers)) {
    return {
      description: null,
      imageUrl: null,
      siteName: finalUrl.hostname,
      title: finalUrl.hostname,
      url: finalUrl.toString(),
    };
  }
  return parsePreviewHtml(new TextDecoder().decode(bytes), finalUrl);
}

function isHtmlResponse(headers: Headers) {
  return (
    headers.get('content-type')?.toLowerCase().includes('text/html') ?? false
  );
}

export async function resolveSafePreviewAddress(
  url: URL,
  resolveHost?: PreviewResolver
) {
  const records = await resolvePublicUrlRecords(
    url,
    PREVIEW_VALIDATION,
    resolveHost
  );
  return records[0];
}

export function isPrivatePreviewIp(value: string) {
  return isPrivateOrReservedIp(value, { allowMappedPublicIpv4: true });
}

function parsePreviewHtml(html: string, url: URL): ChatLinkPreviewResult {
  const title =
    getMetaContent(html, 'property', 'og:title') ||
    getMetaContent(html, 'name', 'twitter:title') ||
    getTitle(html) ||
    url.hostname;
  const description =
    getMetaContent(html, 'property', 'og:description') ||
    getMetaContent(html, 'name', 'description') ||
    getMetaContent(html, 'name', 'twitter:description');
  const siteName =
    getMetaContent(html, 'property', 'og:site_name') || url.hostname;
  return {
    description: cleanText(description, 800),
    imageUrl: null,
    siteName: cleanText(siteName, 120),
    title: cleanText(title, 300),
    url: url.toString(),
  };
}

function getMetaContent(html: string, attrName: string, attrValue: string) {
  const tagPattern = new RegExp(
    `<meta\\b(?=[^>]*\\b${attrName}=["']${escapeRegExp(attrValue)}["'])[^>]*>`,
    'iu'
  );
  const tag = html.match(tagPattern)?.[0];
  if (!tag) return null;

  return readAttribute(tag, 'content');
}

function getTitle(html: string) {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/iu)?.[1];
  return title ? decodeHtmlEntities(title) : null;
}

function readAttribute(tag: string, name: string) {
  const value = tag.match(new RegExp(`\\b${name}=["']([^"']*)["']`, 'iu'))?.[1];
  return value ? decodeHtmlEntities(value) : null;
}

function cleanText(value: string | null, maxLength: number) {
  if (!value) return null;

  const normalized = value.replace(/\s+/gu, ' ').trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function decodeHtmlEntities(value: string) {
  const entities: Record<string, string> = {
    '#39': "'",
    amp: '&',
    gt: '>',
    lt: '<',
    quot: '"',
  };

  return value.replace(/&(?:amp|quot|#39|lt|gt);/giu, (entity) => {
    const name = entity.slice(1, -1).toLowerCase();
    return entities[name] ?? entity;
  });
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
