export const WORLDS_BASE_PATH = '/worlds' as const;

export const WORLDS_SECTIONS = ['explore', 'mind', 'labs', 'studio'] as const;

export type WorldsSection = (typeof WORLDS_SECTIONS)[number];

export const WORLDS_LEGACY_SECTION_REDIRECTS = { hive: 'labs' } as const;

export type WorldsLegacySection = keyof typeof WORLDS_LEGACY_SECTION_REDIRECTS;

const SECTIONS = new Set<string>(WORLDS_SECTIONS);
const PLATFORM_APEX = 'tuturuuu.com';
const WORLDS_NAMESPACE = 'worlds.tuturuuu.com';
const MAX_PATH_LENGTH = 512;
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const HOST_REJECT = /[:/?#@[\]\\\s_]/;

function canonicalSection(segment: string): WorldsSection | null {
  const redirected =
    segment in WORLDS_LEGACY_SECTION_REDIRECTS
      ? WORLDS_LEGACY_SECTION_REDIRECTS[segment as WorldsLegacySection]
      : segment;
  return SECTIONS.has(redirected) ? (redirected as WorldsSection) : null;
}

/** Canonical `/worlds` pathname, or `null` when the path is outside Worlds or unsafe. */
export function resolveCanonicalWorldsPath(pathname: string): string | null {
  if (
    typeof pathname !== 'string' ||
    pathname.length === 0 ||
    pathname.length > MAX_PATH_LENGTH ||
    CONTROL.test(pathname) ||
    pathname.includes('%') ||
    pathname.includes('\\') ||
    pathname.includes('//') ||
    pathname.includes('..') ||
    pathname.includes('?') ||
    pathname.includes('#')
  ) {
    return null;
  }
  if (
    pathname !== WORLDS_BASE_PATH &&
    !pathname.startsWith(`${WORLDS_BASE_PATH}/`)
  ) {
    return null;
  }

  const segments = pathname.split('/');
  if (segments[0] !== '' || segments[1] !== 'worlds') return null;
  if (
    segments
      .slice(1)
      .some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    return null;
  }
  if (segments.length === 2) return WORLDS_BASE_PATH;

  const section = canonicalSection(segments[2] ?? '');
  if (!section) return null;
  const rest = segments.slice(3);
  if (!rest.every((segment) => SEGMENT.test(segment))) return null;
  const suffix = rest.length === 0 ? '' : `/${rest.join('/')}`;
  return `${WORLDS_BASE_PATH}/${section}${suffix}`;
}

function isIpv4(value: string): boolean {
  const octets = value.split('.');
  if (octets.length !== 4) return false;
  return octets.every((octet) => {
    if (!/^\d{1,3}$/.test(octet)) return false;
    const number = Number(octet);
    return octet === String(number) && number <= 255;
  });
}

function canonicalHostname(input: string): string | null {
  if (
    typeof input !== 'string' ||
    input.length === 0 ||
    input.length > 254 ||
    CONTROL.test(input) ||
    HOST_REJECT.test(input)
  ) {
    return null;
  }
  const hostname = input.toLowerCase().replace(/\.$/, '');
  if (
    !hostname ||
    hostname.length > 253 ||
    hostname.includes('..') ||
    hostname.startsWith('.') ||
    hostname.endsWith('.')
  ) {
    return null;
  }
  const labels = hostname.split('.');
  const suffix = labels.at(-1);
  if (
    labels.length < 2 ||
    !suffix ||
    !/^[a-z]/.test(suffix) ||
    !labels.every((label) => LABEL.test(label))
  ) {
    return null;
  }
  return hostname;
}

/**
 * Published user worlds stay off the `tuturuuu.com` origin.
 * One DNS label under `worlds.tuturuuu.com`, or a custom domain, is eligible.
 */
export function isOffApexPublishedWorldHost(hostname: string): boolean {
  if (typeof hostname !== 'string') return false;
  const bare = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (isIpv4(bare)) return false;
  const host = canonicalHostname(hostname.trim());
  if (!host) return false;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === 'internal' ||
    host.endsWith('.internal') ||
    host === PLATFORM_APEX ||
    host === `www.${PLATFORM_APEX}`
  ) {
    return false;
  }
  if (host.endsWith(`.${WORLDS_NAMESPACE}`)) {
    return LABEL.test(host.slice(0, -(WORLDS_NAMESPACE.length + 1)));
  }
  return host !== WORLDS_NAMESPACE && !host.endsWith(`.${PLATFORM_APEX}`);
}
