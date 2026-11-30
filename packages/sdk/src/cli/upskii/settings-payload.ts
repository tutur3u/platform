import { z } from 'zod';
import { CLI_EXIT, CliError } from '../cli-contracts';

/**
 * A settings update payload is untrusted input, whether it comes from a flag
 * or a file another account could have authored. It must be a plain JSON
 * object with identifier keys and bounded JSON values; anything else is
 * refused before a request is built.
 */
const settingsKey = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/u)
  .refine((key) => !['constructor', 'prototype'].includes(key));
const scalar = z.union([
  z.boolean(),
  z.number().finite(),
  z.string().max(4096),
  z.null(),
]);
const value = (depth: number): z.ZodType<unknown> =>
  depth === 0
    ? z.union([scalar, z.array(scalar).max(100)])
    : z.union([
        scalar,
        z.array(z.lazy(() => value(depth - 1))).max(100),
        z
          .record(
            settingsKey,
            z.lazy(() => value(depth - 1))
          )
          .refine((record) => Object.keys(record).length <= 64),
      ]);

export const settingsPayloadSchema = z
  .record(settingsKey, value(2))
  .refine((record) => Object.keys(record).length > 0)
  .refine((record) => Object.keys(record).length <= 64);

const MAX_PAYLOAD_BYTES = 64 * 1024;

export function parseSettingsPayload(
  input: unknown,
  source: string
): Record<string, unknown> {
  const plain =
    input !== null &&
    typeof input === 'object' &&
    !Array.isArray(input) &&
    Object.getPrototypeOf(input) === Object.prototype;
  const parsed = plain ? settingsPayloadSchema.safeParse(input) : null;
  if (
    !parsed?.success ||
    JSON.stringify(parsed.data).length > MAX_PAYLOAD_BYTES
  ) {
    throw new CliError({
      code: 'INVALID_JSON_PAYLOAD',
      exitCode: CLI_EXIT.usage,
      message: `${source} must be a JSON object of settings: identifier keys (at most 64) and JSON values nested at most three levels.`,
    });
  }
  return parsed.data as Record<string, unknown>;
}
