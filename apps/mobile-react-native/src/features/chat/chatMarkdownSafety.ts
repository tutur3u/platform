import { parseHttpUrl } from '../../logic/shared/url';
import type { ChatCheckedLink } from './threadTypes';

const MAX_ENTITY_PASSES = 3;

/** HTML5 legacy body entities that decode without a trailing semicolon. */
const LEGACY_BODY_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  nbsp: '\u00A0',
  copy: '\u00A9',
  reg: '\u00AE',
};

/** Full named entity map requiring a trailing semicolon (except legacy entries above). */
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  ...LEGACY_BODY_ENTITIES,
  apos: "'",
  trade: '\u2122',
  mdash: '\u2014',
  ndash: '\u2013',
  hellip: '\u2026',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201C',
  rdquo: '\u201D',
  bull: '\u2022',
  middot: '\u00B7',
};

const ENTITY_PATTERN =
  /&(?:#(\d+);?|#[xX]([0-9a-fA-F]+);?|([A-Za-z][A-Za-z0-9]*);?)/g;

const INVISIBLE_OR_BIDI_CHARS =
  /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

const DOMAIN_SUBSTRING_PATTERN =
  /(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}/gi;
const IPV4_SUBSTRING_PATTERN = /\b\d{1,3}(?:\.\d{1,3}){3}\b/g;

function decodeSingleEntity(
  full: string,
  dec: string | undefined,
  hex: string | undefined,
  name: string | undefined
): string {
  if (dec !== undefined) {
    const code = Number.parseInt(dec, 10);
    if (
      Number.isFinite(code) &&
      code > 0 &&
      code <= 0x10ffff &&
      !(code >= 0xd800 && code <= 0xdfff)
    ) {
      return String.fromCodePoint(code);
    }
    return full;
  }
  if (hex !== undefined) {
    const code = Number.parseInt(hex, 16);
    if (
      Number.isFinite(code) &&
      code > 0 &&
      code <= 0x10ffff &&
      !(code >= 0xd800 && code <= 0xdfff)
    ) {
      return String.fromCodePoint(code);
    }
    return full;
  }
  if (name !== undefined) {
    const lower = name.toLowerCase();
    if (full.endsWith(';')) {
      const exact = NAMED_ENTITIES[name] ?? NAMED_ENTITIES[lower];
      if (exact !== undefined) return exact;
      return full;
    }
    // Without a semicolon, HTML5 body parsing decodes only legacy entities (exact or prefix, e.g. `&copy2026`).
    const legacyExact = LEGACY_BODY_ENTITIES[lower];
    if (legacyExact !== undefined) return legacyExact;
    for (let len = name.length - 1; len >= 2; len -= 1) {
      const prefix = lower.slice(0, len);
      const mapped = LEGACY_BODY_ENTITIES[prefix];
      if (mapped !== undefined) {
        return mapped + name.slice(len);
      }
    }
  }
  return full;
}

/**
 * Decodes HTML character references in bridged external chat messages up to
 * three passes, matching Flutter `decodeChatCharacterReferences`.
 * Decoded `<` and `>` are never treated as HTML markup.
 */
export function decodeChatCharacterReferences(content: string): string {
  let decoded = content;
  for (let pass = 0; pass < MAX_ENTITY_PASSES; pass += 1) {
    const next = decoded.replace(ENTITY_PATTERN, decodeSingleEntity);
    if (next === decoded) break;
    decoded = next;
  }
  return decoded;
}

function normalizeHostForCompare(host: string): string {
  return host.trim().toLowerCase().replace(/\.+$/, '');
}

function stripInvisibleControls(text: string): string {
  return text.replace(INVISIBLE_OR_BIDI_CHARS, '');
}

/**
 * Extracts hostnames explicitly named inside visible link text (either as a URL,
 * emphasis-wrapped text, or bare domains/IPs anywhere in the label).
 */
export function extractNamedHostsFromText(text: string): string[] {
  const hosts = new Set<string>();
  const cleanedText = stripInvisibleControls(text).trim();
  if (cleanedText.length === 0) return [];

  const tokens = cleanedText.split(/\s+/);
  for (const rawToken of tokens) {
    const token = rawToken.replace(/^[^a-zA-Z0-9[]+|[^a-zA-Z0-9\]]+$/g, '');
    if (token.length === 0) continue;

    if (token.includes('://')) {
      const parsed = parseHttpUrl(token);
      if (parsed) {
        hosts.add(normalizeHostForCompare(parsed.host));
      } else {
        const schemeIdx = token.indexOf('://');
        const rest = token.slice(schemeIdx + 3);
        const authority = rest.split(/[/?#\\]/, 1)[0] ?? '';
        for (const piece of authority.split('@')) {
          const clean = piece.split(':', 1)[0] ?? '';
          if (clean.includes('.')) hosts.add(normalizeHostForCompare(clean));
        }
      }
    }
  }

  // Scan across the entire label so emphasis (`**...**`, `_..._`, `~~...~~`),
  // punctuation, or path tricks (`bank.example/evil.example`) cannot hide another host.
  const withoutMarks = cleanedText.replace(/[*_~`]/g, ' ');
  DOMAIN_SUBSTRING_PATTERN.lastIndex = 0;
  let match = DOMAIN_SUBSTRING_PATTERN.exec(withoutMarks);
  while (match !== null) {
    hosts.add(normalizeHostForCompare(match[0]));
    match = DOMAIN_SUBSTRING_PATTERN.exec(withoutMarks);
  }

  IPV4_SUBSTRING_PATTERN.lastIndex = 0;
  let ipMatch = IPV4_SUBSTRING_PATTERN.exec(withoutMarks);
  while (ipMatch !== null) {
    hosts.add(normalizeHostForCompare(ipMatch[0]));
    ipMatch = IPV4_SUBSTRING_PATTERN.exec(withoutMarks);
  }

  return Array.from(hosts);
}

/**
 * Returns true only when `visibleText` genuinely displays `displayHost` as a host
 * (never buried after `/`, `?`, `#`, or attached to another label or bidi control).
 */
export function labelDisplaysRealHost(
  visibleText: string,
  displayHost: string
): boolean {
  if (INVISIBLE_OR_BIDI_CHARS.test(visibleText)) {
    INVISIBLE_OR_BIDI_CHARS.lastIndex = 0;
    return false;
  }
  INVISIBLE_OR_BIDI_CHARS.lastIndex = 0;

  const lowerVisible = visibleText.toLowerCase();
  const lowerHost = displayHost.toLowerCase();
  let start = 0;
  while (start <= lowerVisible.length - lowerHost.length) {
    const idx = lowerVisible.indexOf(lowerHost, start);
    if (idx === -1) return false;
    const before = idx > 0 ? lowerVisible[idx - 1] : undefined;
    const after = lowerVisible[idx + lowerHost.length];
    const validBefore =
      before === undefined ||
      /\s/.test(before) ||
      before === '(' ||
      (before === '/' &&
        lowerVisible.slice(Math.max(0, idx - 3), idx) === '://');
    const validAfter =
      after === undefined ||
      after === '/' ||
      after === '?' ||
      after === '#' ||
      after === ')' ||
      /\s/.test(after);
    if (validBefore && validAfter) {
      return true;
    }
    start = idx + 1;
  }
  return false;
}

/**
 * Checks a candidate link URL with `parseHttpUrl` (http or https only) and
 * detects whether visible label text names a different host.
 */
export function buildCheckedChatLink(
  rawHref: string,
  visibleText?: string
): ChatCheckedLink | null {
  const parsed = parseHttpUrl(rawHref);
  if (!parsed) return null;

  const displayHost =
    parsed.port !== null ? `${parsed.host}:${parsed.port}` : parsed.host;
  const realNorm = normalizeHostForCompare(parsed.host);
  const label = (visibleText ?? parsed.href).trim() || parsed.href;

  const namedHosts = extractNamedHostsFromText(label);
  const mismatchedHost = namedHosts.some((named) => named !== realNorm);

  return {
    href: parsed.href,
    scheme: parsed.scheme,
    host: parsed.host,
    displayHost,
    visibleText: label,
    mismatchedHost,
  };
}

/**
 * Formats the visible label of a checked link:
 * - If the link text names another host (or uses bidi controls to mask it), shows the real host instead.
 * - Otherwise ensures the real host is shown as a host (directly or in parentheses).
 */
export function formatCheckedLinkLabel(link: ChatCheckedLink): string {
  if (link.mismatchedHost) {
    return link.displayHost;
  }
  const cleanLabel = stripInvisibleControls(link.visibleText).trim();
  if (cleanLabel.length === 0) {
    return link.displayHost;
  }
  if (labelDisplaysRealHost(link.visibleText, link.displayHost)) {
    return cleanLabel;
  }
  return `${cleanLabel} (${link.displayHost})`;
}

/**
 * Resolves the display text of a message for link extraction / plain previews,
 * matching Flutter `chatMessageDisplayContent`.
 */
export function resolveChatDisplayContent(
  content: string,
  externalChat?: boolean
): string {
  return externalChat ? decodeChatCharacterReferences(content) : content;
}
