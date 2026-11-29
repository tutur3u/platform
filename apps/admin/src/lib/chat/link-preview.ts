import 'server-only';

import type { LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import net from 'node:net';
import {
  isBlockedLocalHostname,
  isPrivateOrReservedIp,
  normalizeIpLiteral,
} from '@tuturuuu/utils/public-url-policy';
import { Agent, type Dispatcher, fetch as undiciFetch } from 'undici';

const MAX_HTML_BYTES = 256 * 1024;
const PREVIEW_TIMEOUT_MS = 3500;

export type PreviewFetch = (
  input: URL,
  init: {
    cache: 'no-store';
    dispatcher: Dispatcher;
    headers: Record<string, string>;
    redirect: 'manual';
    signal: AbortSignal;
  }
) => Promise<Response>;

export type PreviewResolver = (hostname: string) => Promise<LookupAddress[]>;
export type PreviewDispatcherFactory = (record: LookupAddress) => Dispatcher;

export interface PreviewFetchDependencies {
  createDispatcher: PreviewDispatcherFactory;
  fetchImpl: PreviewFetch;
  resolveHost: PreviewResolver;
}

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
  return fetchChatLinkPreviewWithDependencies(inputUrl, {
    createDispatcher: createPinnedDispatcher,
    fetchImpl: undiciFetch as unknown as PreviewFetch,
    resolveHost: resolvePreviewHost,
  });
}

export async function fetchChatLinkPreviewWithDependencies(
  inputUrl: string,
  dependencies: PreviewFetchDependencies
): Promise<ChatLinkPreviewResult> {
  let url = new URL(normalizeChatPreviewUrl(inputUrl));

  for (let redirectCount = 0; redirectCount < 3; redirectCount += 1) {
    const address = await resolveSafePreviewAddress(
      url,
      dependencies.resolveHost
    );
    const dispatcher = dependencies.createDispatcher(address);

    try {
      const response = await dependencies.fetchImpl(url, {
        cache: 'no-store',
        dispatcher,
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'User-Agent': 'Tuturuuu-Chat-LinkPreview/1.0',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(PREVIEW_TIMEOUT_MS),
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) break;

        url = new URL(location, url);
        url = new URL(normalizeChatPreviewUrl(url.toString()));
        continue;
      }

      if (!response.ok) {
        throw new Error(`preview_fetch_failed:${response.status}`);
      }

      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.toLowerCase().includes('text/html')) {
        return {
          description: null,
          imageUrl: null,
          siteName: url.hostname,
          title: url.hostname,
          url: url.toString(),
        };
      }

      const html = await readLimitedText(response);
      return parsePreviewHtml(html, url);
    } finally {
      await closeDispatcher(dispatcher);
    }
  }

  throw new Error('preview_redirect_limit');
}

export async function resolveSafePreviewAddress(
  url: URL,
  resolveHost: PreviewResolver = resolvePreviewHost
) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('preview_url_scheme_forbidden');
  }

  if (url.username || url.password) {
    throw new Error('preview_url_credentials_forbidden');
  }

  if (url.port === '0') {
    throw new Error('preview_url_port_forbidden');
  }

  if (isBlockedHostname(url.hostname)) {
    throw new Error('preview_url_host_forbidden');
  }

  const records = await resolveHost(url.hostname);
  if (records.length === 0) {
    throw new Error('preview_url_network_forbidden');
  }

  if (
    records.some((record) =>
      isPrivateOrReservedIp(record.address, {
        allowMappedPublicIpv4: true,
        failClosedOnNonIp: true,
      })
    )
  ) {
    throw new Error('preview_url_network_forbidden');
  }

  return records[0] as LookupAddress;
}

async function resolvePreviewHost(hostname: string) {
  const ipLiteral = normalizeIpLiteral(hostname);
  const ipVersion = net.isIP(ipLiteral);

  if (ipVersion) {
    return [
      {
        address: ipLiteral,
        family: ipVersion,
      },
    ];
  }

  return lookup(hostname, { all: true, verbatim: true });
}

function isBlockedHostname(hostname: string) {
  return isBlockedLocalHostname(hostname) || isPrivatePreviewIp(hostname);
}

export function isPrivatePreviewIp(value: string) {
  return isPrivateOrReservedIp(value, { allowMappedPublicIpv4: true });
}

function createPinnedDispatcher(record: LookupAddress) {
  return new Agent({
    connect: {
      lookup: ((
        _hostname: string,
        options: { all?: boolean } | number | undefined,
        callback: (
          error: NodeJS.ErrnoException | null,
          address: string | LookupAddress[],
          family?: number
        ) => void
      ) => {
        if (typeof options === 'object' && options?.all) {
          callback(null, [record]);
          return;
        }
        callback(null, record.address, record.family);
      }) as never,
    },
  });
}

async function closeDispatcher(dispatcher: Dispatcher) {
  await dispatcher.close().catch(() => null);
}

async function readLimitedText(response: Response) {
  if (!response.body) return response.text();

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;

  while (bytes < MAX_HTML_BYTES) {
    const { done, value } = await reader.read();
    if (done || !value) break;

    const remaining = MAX_HTML_BYTES - bytes;
    const chunk = value.length > remaining ? value.slice(0, remaining) : value;
    chunks.push(chunk);
    bytes += chunk.length;
  }

  await reader.cancel().catch(() => null);
  return new TextDecoder().decode(concatChunks(chunks, bytes));
}

function concatChunks(chunks: Uint8Array[], totalLength: number) {
  const output = new Uint8Array(totalLength);
  let offset = 0;

  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }

  return output;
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
