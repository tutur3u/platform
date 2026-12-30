import { parseHttpUrl } from '../../logic/shared/url';

export interface SafeToolLink {
  readonly href: string;
  readonly host: string;
}

type Ipv4Quad = readonly [number, number, number, number];
type Ipv6Groups = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

const LOCAL_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.localdomain',
  '.internal',
  '.arpa',
  '.lan',
  '.home',
  '.corp',
  '.intranet',
  '.private',
] as const;

function parseCanonicalIpv4(host: string): Ipv4Quad | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;

  const octets: number[] = [];
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) return null;
    const value = Number.parseInt(part, 10);
    if (value < 0 || value > 255) return null;
    octets.push(value);
  }

  const a = octets[0];
  const b = octets[1];
  const c = octets[2];
  const d = octets[3];
  if (
    a === undefined ||
    b === undefined ||
    c === undefined ||
    d === undefined
  ) {
    return null;
  }
  return [a, b, c, d];
}

function isPrivateOrLocalIpv4([a, b, c]: Ipv4Quad): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function parseIpv6Groups(inner: string): Ipv6Groups | null {
  if (inner.length === 0 || inner.includes('%')) return null;

  let normalized = inner;
  if (normalized.includes('.')) {
    const lastColon = normalized.lastIndexOf(':');
    if (lastColon === -1) return null;
    const quad = parseCanonicalIpv4(normalized.slice(lastColon + 1));
    if (quad === null) return null;
    const [a, b, c, d] = quad;
    const hi = ((a << 8) | b).toString(16);
    const lo = ((c << 8) | d).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const compressionParts = normalized.split('::');
  if (compressionParts.length > 2) return null;

  let rawGroups: string[];
  if (compressionParts.length === 2) {
    const leftPart = compressionParts[0] ?? '';
    const rightPart = compressionParts[1] ?? '';
    const left = leftPart.length > 0 ? leftPart.split(':') : [];
    const right = rightPart.length > 0 ? rightPart.split(':') : [];
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    rawGroups = [...left, ...Array<string>(missing).fill('0'), ...right];
  } else {
    rawGroups = normalized.split(':');
    if (rawGroups.length !== 8) return null;
  }

  const groups: number[] = [];
  for (const token of rawGroups) {
    if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
    groups.push(Number.parseInt(token, 16));
  }

  const g0 = groups[0];
  const g1 = groups[1];
  const g2 = groups[2];
  const g3 = groups[3];
  const g4 = groups[4];
  const g5 = groups[5];
  const g6 = groups[6];
  const g7 = groups[7];
  if (
    g0 === undefined ||
    g1 === undefined ||
    g2 === undefined ||
    g3 === undefined ||
    g4 === undefined ||
    g5 === undefined ||
    g6 === undefined ||
    g7 === undefined
  ) {
    return null;
  }
  return [g0, g1, g2, g3, g4, g5, g6, g7];
}

function isPublicGlobalIpv6(groups: Ipv6Groups): boolean {
  const [g0, g1, g2] = groups;
  // Require Global Unicast (2000::/3); excludes ::, ::1, IPv4-mapped, NAT64, ULA, link-local, multicast.
  if ((g0 & 0xe000) !== 0x2000) return false;
  // Teredo (2001:0000::/32)
  if (g0 === 0x2001 && g1 === 0x0000) return false;
  // Benchmarking (2001:0002::/48)
  if (g0 === 0x2001 && g1 === 0x0002 && g2 === 0x0000) return false;
  // ORCHID / ORCHIDv2 (2001:10::/28, 2001:20::/28)
  if (g0 === 0x2001 && ((g1 & 0xfff0) === 0x0010 || (g1 & 0xfff0) === 0x0020)) {
    return false;
  }
  // Documentation (2001:db8::/32)
  if (g0 === 0x2001 && g1 === 0x0db8) return false;
  // 6to4 (2002::/16): reject when embedded IPv4 targets a private/local range.
  if (g0 === 0x2002) {
    const embedded: Ipv4Quad = [
      (g1 >> 8) & 0xff,
      g1 & 0xff,
      (g2 >> 8) & 0xff,
      g2 & 0xff,
    ];
    if (isPrivateOrLocalIpv4(embedded)) return false;
  }
  return true;
}

function isNumericLabel(label: string): boolean {
  return /^(?:\d+|0x[0-9a-f]+)$/.test(label);
}

/**
 * Validates a tool-provided URL for safe external opening:
 * - HTTPS only (via shared `parseHttpUrl`)
 * - Rejects loopback, private, link-local, CGNAT, multicast, reserved IPv4/IPv6
 * - Rejects single-label hostnames and local network domain suffixes
 * Returns the trimmed URL and display host so callers can show the host before opening.
 */
export function resolveSafeToolUrl(
  raw: string | null | undefined
): SafeToolLink | null {
  const parsed = parseHttpUrl(raw);
  if (parsed === null || parsed.scheme !== 'https') return null;

  const lowerHost = parsed.host.toLowerCase();
  // The system turns other scripts into plain letters and digits when it opens
  // the link, so such a host could end up somewhere else than shown here.
  if (!/^[a-z0-9._:[\]-]+$/.test(lowerHost)) return null;

  if (lowerHost.startsWith('[') && lowerHost.endsWith(']')) {
    const groups = parseIpv6Groups(lowerHost.slice(1, -1));
    if (groups === null || !isPublicGlobalIpv6(groups)) return null;
  } else {
    const labels = lowerHost.split('.');
    const lastLabel = labels[labels.length - 1];
    if (lastLabel === undefined) return null;

    if (labels.every(isNumericLabel)) {
      const quad = parseCanonicalIpv4(lowerHost);
      if (quad === null || isPrivateOrLocalIpv4(quad)) return null;
    } else {
      if (labels.length < 2) return null;
      if (isNumericLabel(lastLabel)) return null;
      if (
        lowerHost === 'localhost' ||
        LOCAL_HOST_SUFFIXES.some((suffix) => lowerHost.endsWith(suffix))
      ) {
        return null;
      }
    }
  }

  const host =
    parsed.port !== null && parsed.port !== 443
      ? `${lowerHost}:${parsed.port}`
      : lowerHost;

  return { href: parsed.href, host };
}
