import { inferenceBaseUrl } from '@tuturuuu/research-core';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export type Env = Readonly<Record<string, string | undefined>>;

/**
 * Credentials are configured by environment variable NAME only. Each slot is
 * bound to its own disjoint allowlist so an infrastructure, gateway, or GPU
 * node credential can never be referenced by a client endpoint header across
 * any combination of profiles.
 */
export const credentialEnvPattern = /^RESEARCH_[A-Z0-9_]{1,64}$/;

/** Fixed per-slot allowlists for on-prem infrastructure credentials. */
export const infraCredentialAllowlist = Object.freeze({
  postgresUrl: Object.freeze(['RESEARCH_PG_URL'] as const),
  s3AccessKeyId: Object.freeze(['RESEARCH_S3_ACCESS_KEY_ID'] as const),
  s3SecretAccessKey: Object.freeze(['RESEARCH_S3_SECRET_ACCESS_KEY'] as const),
  s3SessionToken: Object.freeze(['RESEARCH_S3_SESSION_TOKEN'] as const),
  qdrantApiKey: Object.freeze(['RESEARCH_QDRANT_API_KEY'] as const),
});

export const infraCredentialNames: ReadonlySet<string> = new Set<string>([
  ...infraCredentialAllowlist.postgresUrl,
  'RESEARCH_PG_PASSWORD',
  ...infraCredentialAllowlist.s3AccessKeyId,
  ...infraCredentialAllowlist.s3SecretAccessKey,
  ...infraCredentialAllowlist.s3SessionToken,
  ...infraCredentialAllowlist.qdrantApiKey,
]);

export const gatewayCredentialNames: ReadonlySet<string> = new Set<string>([
  'RESEARCH_GATEWAY_ACCOUNT_ID',
  'RESEARCH_GATEWAY_ID',
  'RESEARCH_GATEWAY_TOKEN',
]);

/** Allowlisted namespace for client endpoint request header variables. */
export const clientHeaderEnvPattern = /^RESEARCH_CLIENT_[A-Z0-9_]{1,48}$/;

const forbiddenClientHeaderSegmentPattern =
  /(?:^|_)(?:PG|POSTGRES|POSTGRESQL|DATABASE|PGURL|DB_URL|DB_CONN|S3|QDRANT|GATEWAY|NODE)(?:_|$)/;

const protectedNodeAccessEnvPattern =
  /^RESEARCH_NODE_[A-Z0-9_]+_ACCESS_CLIENT_(?:ID|SECRET)$/;

const protectedSecretEnvKeyPattern =
  /(?:^|_)(?:PG_URL|PG_PASSWORD|DATABASE_URL|POSTGRES(?:QL)?_URL|PGURL|DB_CONN|S3_SECRET_ACCESS_KEY|QDRANT_API_KEY|GATEWAY_TOKEN|ACCESS_CLIENT_SECRET)$/;

export function credentialEnvName(value: unknown, field: string): string {
  if (typeof value !== 'string' || !credentialEnvPattern.test(value))
    throw new TypeError(
      `${field} must name a RESEARCH_* environment variable, never hold a value`
    );
  return value;
}

/** Validates an infrastructure credential slot against its explicit fixed allowlist. */
export function allowlistedInfraCredentialEnv(
  value: unknown,
  allowed: readonly string[],
  field: string
): string {
  if (typeof value !== 'string' || !allowed.includes(value))
    throw new TypeError(
      `${field} must be ${allowed.join(' or ')}; arbitrary RESEARCH_* names are refused`
    );
  return value;
}

/** Exact Access service-token environment variable names bound to one node id. */
export function expectedNodeAccessEnv(nodeId: string): {
  accessClientIdEnv: string;
  accessClientSecretEnv: string;
} {
  const stem = `RESEARCH_NODE_${nodeId.toUpperCase().replace(/-/g, '_')}_ACCESS_CLIENT`;
  return {
    accessClientIdEnv: `${stem}_ID`,
    accessClientSecretEnv: `${stem}_SECRET`,
  };
}

/** Validates a client endpoint header variable against the RESEARCH_CLIENT_* allowlist. */
export function clientHeaderEnvName(value: unknown, field: string): string {
  const name = credentialEnvName(value, field);
  if (
    !clientHeaderEnvPattern.test(name) ||
    forbiddenClientHeaderSegmentPattern.test(name)
  )
    throw new TypeError(
      `${field} must name an allowlisted RESEARCH_CLIENT_* variable (infrastructure, gateway, database, and node credentials are refused)`
    );
  return name;
}

/** Whether an environment variable holds a protected infrastructure, gateway, database, or node credential. */
export function isProtectedSecretEnvKey(name: string): boolean {
  return (
    infraCredentialNames.has(name) ||
    gatewayCredentialNames.has(name) ||
    protectedNodeAccessEnvPattern.test(name) ||
    protectedSecretEnvKeyPattern.test(name)
  );
}

/** Reads a credential at call time. Errors name the variable, never its value. */
export function credentialFrom(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new TypeError(`Missing credential variable ${name}`);
  return value;
}

/**
 * Service base URL under the shared inference endpoint rule: https, or plain
 * http on loopback only, with no credentials, query or fragment.
 */
export function serviceBaseUrl(value: unknown, field: string): string {
  const url = typeof value === 'string' ? inferenceBaseUrl(value) : null;
  if (!url)
    throw new TypeError(
      `${field} must use https, or http on loopback only, with no credentials, query or fragment`
    );
  return url;
}

/** Reads at most `maxBytes` of a response body. */
export async function boundedBytes(
  response: Response,
  maxBytes: number
): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new RangeError('Response exceeds read limit');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function boundedJson(
  response: Response,
  maxBytes: number
): Promise<unknown> {
  return JSON.parse(
    new TextDecoder().decode(await boundedBytes(response, maxBytes))
  );
}
