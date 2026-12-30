import { parseHttpUrl } from '../../logic/shared/url';
import { resolveChatDisplayContent } from './chatMarkdownParser';
import type { ChatLinkPreviewData } from './threadTypes';

/** Matches Flutter `ChatLinkPreviewStore.maxUrls` and web. */
export const MAX_CHAT_LINK_PREVIEW_URLS = 5;

const URL_PATTERN = /https?:\/\/[^\s<>"']+/gi;
const TRAILING_PUNCTUATION = /[.,;:!?)\]]+$/;

/**
 * Extracts distinct checked http(s) links from message content in first-seen
 * order without trailing punctuation, capped at `MAX_CHAT_LINK_PREVIEW_URLS`.
 */
export function extractChatLinks(
  content: string,
  options?: { readonly externalChat?: boolean }
): string[] {
  const source = resolveChatDisplayContent(content, options?.externalChat);
  const seen = new Set<string>();
  URL_PATTERN.lastIndex = 0;

  let match = URL_PATTERN.exec(source);
  while (match !== null) {
    const cleaned = match[0].replace(TRAILING_PUNCTUATION, '');
    if (cleaned.length > 0 && parseHttpUrl(cleaned) !== null) {
      seen.add(cleaned);
      if (seen.size >= MAX_CHAT_LINK_PREVIEW_URLS) break;
    }
    match = URL_PATTERN.exec(source);
  }

  return Array.from(seen);
}

/**
 * Normalizes a URL the way the server's preview route does: drops fragment
 * and normalizes an empty path to `/`, returning `null` if invalid.
 */
export function normalizePreviewUrlKey(raw: string): string | null {
  const parsed = parseHttpUrl(raw);
  if (!parsed) return null;

  const withoutFragment = parsed.href.split('#', 1)[0] ?? parsed.href;
  const schemeSep = withoutFragment.indexOf('://');
  const afterScheme = withoutFragment.slice(schemeSep + 3);
  const slashIdx = afterScheme.indexOf('/');
  const queryIdx = afterScheme.indexOf('?');

  const schemePrefix = `${parsed.scheme}://`;
  const authorityEnd =
    slashIdx !== -1 && (queryIdx === -1 || slashIdx < queryIdx)
      ? slashIdx
      : queryIdx !== -1
        ? queryIdx
        : afterScheme.length;

  const authority = afterScheme.slice(0, authorityEnd).toLowerCase();
  const rest = afterScheme.slice(authorityEnd);
  const normalizedRest =
    rest.length === 0 ? '/' : rest.startsWith('?') ? `/${rest}` : rest;

  return `${schemePrefix}${authority}${normalizedRest}`;
}

/**
 * Matches server-provided previews to extracted URLs, matching Flutter
 * `pairChatLinkPreviews`: pairs by position when every URL normalizes and
 * preview count matches unique normalized URLs (supporting redirects);
 * otherwise pairs by normalized URL key.
 */
export function pairChatLinkPreviews(
  urls: readonly string[],
  previews: readonly ChatLinkPreviewData[]
): Record<string, ChatLinkPreviewData> {
  const keys: string[] = [];
  const urlsByKey = new Map<string, string[]>();
  let everyKeyKnown = true;

  for (const url of urls) {
    const key = normalizePreviewUrlKey(url);
    if (key === null) {
      everyKeyKnown = false;
      continue;
    }
    const existing = urlsByKey.get(key);
    if (existing) {
      existing.push(url);
    } else {
      keys.push(key);
      urlsByKey.set(key, [url]);
    }
  }

  const result: Record<string, ChatLinkPreviewData> = {};

  if (everyKeyKnown && previews.length === keys.length) {
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index];
      const preview = previews[index];
      if (!key || !preview) continue;
      for (const url of urlsByKey.get(key) ?? []) {
        result[url] = preview;
      }
    }
    return result;
  }

  const byKey = new Map<string, ChatLinkPreviewData>();
  for (const preview of previews) {
    const key = normalizePreviewUrlKey(preview.url);
    if (key !== null && !byKey.has(key)) {
      byKey.set(key, preview);
    }
  }

  for (const url of urls) {
    const key = normalizePreviewUrlKey(url);
    if (key === null) continue;
    const matched = byKey.get(key);
    if (matched) {
      result[url] = matched;
    }
  }

  return result;
}

export function hasPreviewText(value: string | null | undefined): boolean {
  return value !== null && value !== undefined && value.trim().length > 0;
}

/**
 * Filters paired previews to distinct cards with server-supplied title or
 * description (matching Flutter `ChatLinkPreviews`). Images are never shown.
 */
export function resolveVisibleLinkPreviews(
  content: string,
  serverPreviews: readonly ChatLinkPreviewData[] | undefined,
  options?: { readonly externalChat?: boolean }
): ChatLinkPreviewData[] {
  if (!serverPreviews || serverPreviews.length === 0) return [];
  const urls = extractChatLinks(content, options);
  if (urls.length === 0) return [];

  const paired = pairChatLinkPreviews(urls, serverPreviews);
  const seen = new Set<ChatLinkPreviewData>();
  const visible: ChatLinkPreviewData[] = [];

  for (const url of urls) {
    const preview = paired[url];
    if (!preview || seen.has(preview)) continue;
    if (hasPreviewText(preview.title) || hasPreviewText(preview.description)) {
      seen.add(preview);
      visible.push(preview);
    }
  }

  return visible;
}
