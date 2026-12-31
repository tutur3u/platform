// Pure http/https URL parser that does not depend on React Native's incomplete global URL class.

export interface ParsedHttpUrl {
  readonly scheme: 'http' | 'https';
  readonly host: string;
  readonly port: number | null;
  readonly href: string;
}

function hasControlOrWhitespace(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function isValidPort(rawPort: string): number | null {
  if (!/^\d{1,5}$/.test(rawPort)) return null;
  const port = Number.parseInt(rawPort, 10);
  return port >= 1 && port <= 65535 ? port : null;
}

function isValidIpv6Host(inner: string): boolean {
  if (inner.length === 0 || !inner.includes(':')) return false;
  return /^[0-9a-fA-F:.]+$/.test(inner);
}

function isValidRegularHost(host: string): boolean {
  if (host.length === 0 || host.length > 253) return false;
  if (host.startsWith('.') || host.endsWith('.')) return false;
  const labels = host.split('.');
  for (const label of labels) {
    if (label.length === 0 || label.length > 63) return false;
    if (label.startsWith('-') || label.endsWith('-')) return false;
    // Refuse characters forbidden in URL host authorities.
    if (/[\\/?#@[\]:<>"'`{}|^%\s]/.test(label)) return false;
  }
  return true;
}

/**
 * Parses an absolute `http` or `https` URL with a valid non-empty host.
 * Refuses all other schemes, relative URLs, anything before the host that ends in `@`, backslashes, and empty hosts.
 */
export function parseHttpUrl(
  raw: string | null | undefined
): ParsedHttpUrl | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || hasControlOrWhitespace(trimmed)) return null;

  const schemeSep = trimmed.indexOf('://');
  if (schemeSep <= 0) return null;

  const rawScheme = trimmed.slice(0, schemeSep).toLowerCase();
  if (rawScheme !== 'http' && rawScheme !== 'https') return null;

  const rest = trimmed.slice(schemeSep + 3);
  if (rest.length === 0) return null;

  let authorityEnd = rest.length;
  for (let i = 0; i < rest.length; i += 1) {
    const ch = rest[i];
    if (ch === '/' || ch === '?' || ch === '#') {
      authorityEnd = i;
      break;
    }
    if (ch === '\\') {
      return null;
    }
  }

  const authority = rest.slice(0, authorityEnd);
  if (authority.length === 0 || authority.includes('@')) return null;

  if (authority.startsWith('[')) {
    const closeIdx = authority.indexOf(']');
    if (closeIdx <= 1) return null;
    const inner = authority.slice(1, closeIdx);
    if (!isValidIpv6Host(inner)) return null;
    const afterBracket = authority.slice(closeIdx + 1);
    if (afterBracket.length === 0) {
      return {
        scheme: rawScheme,
        host: `[${inner}]`,
        port: null,
        href: trimmed,
      };
    }
    if (!afterBracket.startsWith(':')) return null;
    const port = isValidPort(afterBracket.slice(1));
    if (port === null) return null;
    return { scheme: rawScheme, host: `[${inner}]`, port, href: trimmed };
  }

  const colonIdx = authority.indexOf(':');
  if (colonIdx === -1) {
    if (!isValidRegularHost(authority)) return null;
    return { scheme: rawScheme, host: authority, port: null, href: trimmed };
  }
  if (authority.indexOf(':', colonIdx + 1) !== -1) {
    return null;
  }

  const host = authority.slice(0, colonIdx);
  const rawPort = authority.slice(colonIdx + 1);
  const port = isValidPort(rawPort);
  if (port === null || !isValidRegularHost(host)) return null;

  return { scheme: rawScheme, host, port, href: trimmed };
}

/** Returns the trimmed URL if it is a valid absolute `http`/`https` URL with a host, else `null`. */
export function resolveAbsoluteHttpUrl(
  raw: string | null | undefined
): string | null {
  return parseHttpUrl(raw)?.href ?? null;
}
