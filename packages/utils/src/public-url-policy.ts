/**
 * Portable public-internet URL and IP destination policy.
 *
 * Pure TypeScript with no Node.js, framework, or runtime imports so both
 * server-side Node fetchers and edge/Worker validators can share one exact
 * IPv4/IPv6 and local-hostname classification.
 */

import { PLATFORM_HOSTNAME_ZONES } from './managed-project-hostnames';
import {
  KNOWN_PLATFORM_APEXES,
  RESERVED_WORKSPACE_DOMAIN_ZONES,
} from './workspace-domain-hostnames';

export interface PrivateIpPolicyOptions {
  /** Allow RFC 4291 IPv4-mapped IPv6 addresses whose embedded IPv4 is public. */
  allowMappedPublicIpv4?: boolean;
  /** Allow RFC 6052 NAT64 well-known prefix addresses whose embedded IPv4 is public. */
  allowNat64PublicIpv4?: boolean;
  /** Allow RFC 7723 PCP/TURN anycast 192.0.0.9 and 192.0.0.10. */
  allowProtocolAnycast?: boolean;
  /** Return true when the input is not a recognized IP literal. */
  failClosedOnNonIp?: boolean;
}

const BLOCKED_HOSTNAMES = new Set(['localhost', 'localhost.localdomain']);
const BLOCKED_HOSTNAME_SUFFIXES = [
  '.home.arpa',
  '.internal',
  '.lan',
  '.local',
  '.localdomain',
  '.localhost',
] as const;

const HEX_WORD_PATTERN = /^[0-9a-f]{1,4}$/u;
const DECIMAL_PART_PATTERN = /^(?:0|[1-9]\d*)$/u;
const OCTAL_PART_PATTERN = /^0[0-7]+$/u;
const HEX_PART_PATTERN = /^0x[0-9a-f]+$/iu;

const PLATFORM_DOMAINS = [
  ...PLATFORM_HOSTNAME_ZONES,
  ...KNOWN_PLATFORM_APEXES,
  ...RESERVED_WORKSPACE_DOMAIN_ZONES,
  // Custom production app hostname registered in internal-domain-entries.ts.
  'nova.ai.vn',
  'tuturuuu-e89.workers.dev',
] as const;

export function isPlatformHostname(hostname: string): boolean {
  const host = normalizeHostname(hostname);
  return PLATFORM_DOMAINS.some(
    (domain) => host === domain || host.endsWith(`.${domain}`)
  );
}

export function normalizeIpLiteral(value: string): string {
  const trimmed = value.trim().toLowerCase();
  return trimmed.startsWith('[') && trimmed.endsWith(']')
    ? trimmed.slice(1, -1)
    : trimmed;
}

export function normalizeHostname(hostname: string): string {
  const normalized = normalizeIpLiteral(hostname);
  let end = normalized.length;
  while (end > 0 && normalized[end - 1] === '.') {
    end -= 1;
  }
  return normalized.slice(0, end);
}

/** True for loopback/internal DNS names such as localhost, .local, .internal. */
export function isBlockedLocalHostname(hostname: string): boolean {
  const normalized = normalizeHostname(hostname);
  if (!normalized) return true;
  if (BLOCKED_HOSTNAMES.has(normalized)) return true;
  return BLOCKED_HOSTNAME_SUFFIXES.some((suffix) =>
    normalized.endsWith(suffix)
  );
}

function parseStrictIpv4Octets(
  value: string
): [number, number, number, number] | null {
  const parts = value.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!DECIMAL_PART_PATTERN.test(part)) return null;
    const num = Number(part);
    if (!Number.isInteger(num) || num < 0 || num > 255) return null;
    octets.push(num);
  }
  return octets as [number, number, number, number];
}

function parseIpv4Part(part: string): number | null {
  if (HEX_PART_PATTERN.test(part)) return Number.parseInt(part.slice(2), 16);
  if (OCTAL_PART_PATTERN.test(part)) return Number.parseInt(part, 8);
  if (DECIMAL_PART_PATTERN.test(part)) return Number.parseInt(part, 10);
  return null;
}

/**
 * Parses canonical dotted-quad and POSIX/WHATWG non-canonical numeric IPv4
 * forms (decimal integer, hex 0x..., octal 0..., shorthand a.b / a.b.c).
 */
export function parseIpv4Octets(
  value: string
): [number, number, number, number] | null {
  const normalized = normalizeIpLiteral(value);
  if (!normalized) return null;
  const trimmed = normalized.endsWith('.')
    ? normalized.slice(0, -1)
    : normalized;
  if (!trimmed) return null;

  const parts = trimmed.split('.');
  if (parts.length < 1 || parts.length > 4) return null;

  const numbers: number[] = [];
  for (const part of parts) {
    if (!part) return null;
    const parsed = parseIpv4Part(part);
    if (parsed === null || !Number.isSafeInteger(parsed) || parsed < 0) {
      return null;
    }
    numbers.push(parsed);
  }

  const lastIndex = numbers.length - 1;
  for (let i = 0; i < lastIndex; i += 1) {
    if ((numbers[i] as number) > 255) return null;
  }

  const maxLast = 256 ** (4 - lastIndex) - 1;
  const last = numbers[lastIndex] as number;
  if (last > maxLast) return null;

  let ipv4 = last;
  for (let i = 0; i < lastIndex; i += 1) {
    ipv4 += (numbers[i] as number) * 256 ** (3 - i);
  }

  return [
    (ipv4 >>> 24) & 0xff,
    (ipv4 >>> 16) & 0xff,
    (ipv4 >>> 8) & 0xff,
    ipv4 & 0xff,
  ];
}

type Ipv6Words = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

function parseIpv6SegmentList(segments: string[]): number[] | null {
  const words: number[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i] as string;
    if (seg.includes('.')) {
      if (i !== segments.length - 1) return null;
      const octets = parseStrictIpv4Octets(seg);
      if (!octets) return null;
      words.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      continue;
    }
    if (!HEX_WORD_PATTERN.test(seg)) return null;
    words.push(Number.parseInt(seg, 16));
  }
  return words;
}

/** Parses any valid IPv6 literal (compressed, expanded, or mixed IPv4) into 8 uint16 words. */
export function parseIpv6Words(value: string): Ipv6Words | null {
  const normalized = normalizeIpLiteral(value);
  if (!normalized.includes(':')) return null;

  const doubleColonParts = normalized.split('::');
  if (doubleColonParts.length > 2) return null;

  if (doubleColonParts.length === 1) {
    const words = parseIpv6SegmentList(normalized.split(':'));
    if (!words || words.length !== 8) return null;
    return words as Ipv6Words;
  }

  const [leftRaw = '', rightRaw = ''] = doubleColonParts;
  const left = leftRaw ? parseIpv6SegmentList(leftRaw.split(':')) : [];
  const right = rightRaw ? parseIpv6SegmentList(rightRaw.split(':')) : [];
  if (!left || !right) return null;

  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [
    ...left,
    ...new Array<number>(missing).fill(0),
    ...right,
  ] as Ipv6Words;
}

export function isPrivateOrReservedIpv4Octets(
  octets: [number, number, number, number],
  options: Pick<PrivateIpPolicyOptions, 'allowProtocolAnycast'> = {}
): boolean {
  const [a, b, c, d] = octets;
  if (
    options.allowProtocolAnycast &&
    a === 192 &&
    b === 0 &&
    c === 0 &&
    (d === 9 || d === 10)
  ) {
    return false;
  }

  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function isPrivateOrReservedIpv6Words(
  words: Ipv6Words,
  options: PrivateIpPolicyOptions
): boolean {
  const [w0, w1, w2, w3, w4, w5, w6, w7] = words;

  // ::/128 (unspecified) and ::1/128 (loopback)
  if (
    w0 === 0 &&
    w1 === 0 &&
    w2 === 0 &&
    w3 === 0 &&
    w4 === 0 &&
    w5 === 0 &&
    w6 === 0 &&
    (w7 === 0 || w7 === 1)
  ) {
    return true;
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (
    w0 === 0 &&
    w1 === 0 &&
    w2 === 0 &&
    w3 === 0 &&
    w4 === 0 &&
    w5 === 0xffff
  ) {
    if (!options.allowMappedPublicIpv4) return true;
    return isPrivateOrReservedIpv4Octets(
      [(w6 >>> 8) & 0xff, w6 & 0xff, (w7 >>> 8) & 0xff, w7 & 0xff],
      options
    );
  }

  // ::ffff:0:0:0/96 (IPv4-translated RFC 2765)
  if (
    w0 === 0 &&
    w1 === 0 &&
    w2 === 0 &&
    w3 === 0 &&
    w4 === 0xffff &&
    w5 === 0
  ) {
    return true;
  }

  // ::/96 (deprecated IPv4-compatible IPv6)
  if (w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0) {
    return true;
  }

  // 64:ff9b::/96 (NAT64 well-known prefix RFC 6052)
  if (
    w0 === 0x0064 &&
    w1 === 0xff9b &&
    w2 === 0 &&
    w3 === 0 &&
    w4 === 0 &&
    w5 === 0
  ) {
    if (!options.allowNat64PublicIpv4) return true;
    return isPrivateOrReservedIpv4Octets(
      [(w6 >>> 8) & 0xff, w6 & 0xff, (w7 >>> 8) & 0xff, w7 & 0xff],
      options
    );
  }

  // 64:ff9b:1::/48 (NAT64 local-use RFC 8215)
  if (w0 === 0x0064 && w1 === 0xff9b && w2 === 0x0001) return true;

  // 100::/64 (discard-only RFC 6666)
  if (w0 === 0x0100 && w1 === 0 && w2 === 0 && w3 === 0) return true;

  // 2001::/32 (Teredo), 2001:2::/48 (benchmarking), 2001:10::/28 (ORCHID),
  // 2001:20::/28 (ORCHIDv2), 2001:db8::/32 (documentation)
  if (w0 === 0x2001) {
    if (w1 === 0x0000) return true;
    if (w1 === 0x0002 && w2 === 0x0000) return true;
    if ((w1 & 0xfff0) === 0x0010 || (w1 & 0xfff0) === 0x0020) return true;
    if (w1 === 0x0db8) return true;
  }

  // 2002::/16 (6to4)
  if (w0 === 0x2002) return true;

  // fc00::/7 (unique local), fe80::/10 (link-local), fec0::/10 (site-local),
  // ff00::/8 (multicast)
  if ((w0 & 0xfe00) === 0xfc00) return true;
  if ((w0 & 0xffc0) === 0xfe80) return true;
  if ((w0 & 0xffc0) === 0xfec0) return true;
  if ((w0 & 0xff00) === 0xff00) return true;

  return false;
}

export function isIpLiteral(value: string): boolean {
  const normalized = normalizeIpLiteral(value);
  const [address = ''] = normalized.split('%');
  return parseIpv4Octets(address) !== null || parseIpv6Words(address) !== null;
}

/**
 * Classifies whether an IP literal (IPv4, IPv6, IPv4-mapped, NAT64, scoped
 * zone-ID, or non-canonical numeric IPv4) is private, loopback, link-local,
 * unspecified, or otherwise outside the globally routable public internet.
 */
export function isPrivateOrReservedIp(
  value: string,
  options: PrivateIpPolicyOptions = {}
): boolean {
  const normalized = normalizeIpLiteral(value);
  if (!normalized) return options.failClosedOnNonIp ?? false;

  // RFC 4007 zone-scoped addresses (e.g. fe80::1%eth0, ::1%lo0) are never global.
  if (normalized.includes('%')) {
    const [base = ''] = normalized.split('%');
    if (parseIpv6Words(base) !== null || parseIpv4Octets(base) !== null) {
      return true;
    }
    return options.failClosedOnNonIp ?? false;
  }

  const ipv4 = parseIpv4Octets(normalized);
  if (ipv4) return isPrivateOrReservedIpv4Octets(ipv4, options);

  const ipv6 = parseIpv6Words(normalized);
  if (ipv6) return isPrivateOrReservedIpv6Words(ipv6, options);

  return options.failClosedOnNonIp ?? false;
}
