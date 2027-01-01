// Our own machines read through one Cloudflare Access service token each.
// Access checks the token at the edge. The Worker then verifies the assertion
// Access signs for the request, so a route that bypasses Access gains nothing.
// Main's upload job passes Access too, but its token is not listed here.
import {
  createKeySource,
  decodeBytes,
  decodeObject,
  fetchKeyList,
  type KeySource,
} from './identity';

export const ASSERTION = 'cf-access-jwt-assertion';

const SKEW_SECONDS = 30;
// Access sets the lifetime of an assertion. A longer one is not accepted.
const MAX_LIFETIME_SECONDS = 24 * 60 * 60;
const MAX_TOKEN_LENGTH = 8192;
const MAX_CONFIG_LENGTH = 8192;
const MAX_MACHINES = 20;
const MAX_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

interface Machine {
  name: string;
  client: string;
  until: number;
}

export interface MachineAccess {
  issuer: string;
  audience: string;
  machines: Map<string, Machine>;
}

function day(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return Number.NaN;
  const time = Date.parse(`${value}T00:00:00Z`);
  // Date.parse moves days such as 31 February into the next month.
  return Number.isNaN(time) ||
    new Date(time).toISOString().slice(0, 10) !== value
    ? Number.NaN
    : time;
}

// One mistake refuses every machine: a partly read list could keep a machine
// that an operator meant to remove.
export function readMachines(raw: string | undefined): MachineAccess | null {
  if (!raw || raw.length > MAX_CONFIG_LENGTH) return null;
  try {
    const { team, audience, machines } = JSON.parse(raw);
    if (
      !/^[a-z0-9][a-z0-9-]{0,62}$/.test(team) ||
      !/^[a-f0-9]{64}$/.test(audience) ||
      !Array.isArray(machines) ||
      machines.length > MAX_MACHINES
    )
      return null;
    const known = new Map<string, Machine>();
    const names = new Set<string>();
    for (const { name, client, from, until } of machines) {
      const start = day(from);
      const end = day(until);
      if (
        typeof name !== 'string' ||
        !/^[a-z0-9][a-z0-9-]{0,31}$/.test(name) ||
        typeof client !== 'string' ||
        !/^[\w-]{16,128}\.access$/.test(client) ||
        !(end > start && end - start <= MAX_DAYS * DAY_MS) ||
        known.has(client) ||
        names.has(name)
      )
        return null;
      names.add(name);
      known.set(client, { name, client, until: end });
    }
    return {
      issuer: `https://${team}.cloudflareaccess.com`,
      audience,
      machines: known,
    };
  } catch {
    return null;
  }
}

export type MachineKeys = (issuer: string) => KeySource;

export function createMachineKeys(): MachineKeys {
  const sources = new Map<string, KeySource>();
  return (issuer) => {
    let source = sources.get(issuer);
    if (!source) {
      source = createKeySource(() =>
        fetchKeyList(`${issuer}/cdn-cgi/access/certs`)
      );
      sources.set(issuer, source);
    }
    return source;
  };
}

function matchesTime(claims: Record<string, unknown>, now: number) {
  const { exp, iat, nbf } = claims;
  return (
    Number.isSafeInteger(exp) &&
    Number.isSafeInteger(iat) &&
    (exp as number) > now - SKEW_SECONDS &&
    (iat as number) <= now + SKEW_SECONDS &&
    (exp as number) - (iat as number) <= MAX_LIFETIME_SECONDS &&
    // Access leaves this claim out for service tokens.
    (nbf === undefined ||
      (Number.isSafeInteger(nbf) && (nbf as number) <= now + SKEW_SECONDS))
  );
}

/** Returns the name of the machine that calls, or null. */
export async function identifyMachine(
  token: string | null,
  access: MachineAccess | null,
  keysFor: MachineKeys,
  now: Date
): Promise<string | null> {
  if (!access || !token || token.length > MAX_TOKEN_LENGTH) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const [head, body, signature] = parts;
    const { alg, kid } = decodeObject(head);
    if (alg !== 'RS256' || typeof kid !== 'string' || kid.length > 256)
      return null;
    // Compared before any key or signature work, trusted only after it.
    const claims = decodeObject(body);
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    const machine =
      typeof claims.common_name === 'string'
        ? access.machines.get(claims.common_name)
        : undefined;
    if (
      !machine ||
      now.getTime() >= machine.until ||
      claims.iss !== access.issuer ||
      audiences.length !== 1 ||
      audiences[0] !== access.audience ||
      claims.type !== 'app' ||
      // People have a subject. Only service tokens leave it empty.
      claims.sub !== '' ||
      !matchesTime(claims, Math.floor(now.getTime() / 1000))
    )
      return null;
    const jwk = await keysFor(access.issuer)(kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      decodeBytes(signature),
      new TextEncoder().encode(`${head}.${body}`)
    );
    return valid ? machine.name : null;
  } catch {
    return null;
  }
}
