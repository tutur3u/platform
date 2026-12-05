import { inferenceBaseUrl } from '@tuturuuu/research-core';

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export type Env = Readonly<Record<string, string | undefined>>;

/**
 * Credentials are configured by environment variable NAME only. Names are
 * limited to `RESEARCH_*` so a config file cannot point a service at an
 * unrelated secret (a forge token, a cloud key) in the operator's shell.
 */
export const credentialEnvPattern = /^RESEARCH_[A-Z0-9_]{1,64}$/;

export function credentialEnvName(value: unknown, field: string): string {
  if (typeof value !== 'string' || !credentialEnvPattern.test(value))
    throw new TypeError(
      `${field} must name a RESEARCH_* environment variable, never hold a value`
    );
  return value;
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
