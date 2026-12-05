import { getServerRuntime } from '@tuturuuu/utils/server-runtime';

export function readLocalE2EAuthInternalOrigin(): string | undefined {
  if (getServerRuntime() !== 'node' || process.env.TUTURUUU_E2E_LOCAL !== '1') {
    return undefined;
  }

  const origin = parseAuthInternalOrigin(process.env.AUTH_INTERNAL_ORIGIN);
  if (origin === null) console.warn('Ignoring invalid AUTH_INTERNAL_ORIGIN');
  return origin ?? undefined;
}

export function parseAuthInternalOrigin(
  value: string | undefined
): string | null | undefined {
  if (value === undefined) return undefined;

  // Check the spelling before WHATWG URL normalization accepts IPv4 aliases.
  const originPattern =
    /^https?:\/\/(?:localhost|127\.0\.0\.1|\[[a-f0-9:]+\])(?::[0-9]+)?\/?$/u;
  if (!originPattern.test(value.toLowerCase())) return null;

  try {
    const { hostname, origin } = new URL(value);
    return hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '[::1]'
      ? origin
      : null;
  } catch {
    return null;
  }
}
