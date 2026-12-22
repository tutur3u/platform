import { fileURLToPath } from 'node:url';

const KEY = /^[A-Za-z0-9_-]{43}$/u;
const NAMES = ['SSO_SIGNER_REQUEST_KEY', 'SSO_SIGNER_CONTROL_KEY'];

/** One base64url 32-byte key, or both keys of a rotation. */
function keysOf(raw) {
  if (KEY.test(raw)) return [raw];
  try {
    const { current, previous, ...rest } = JSON.parse(raw);
    if (
      Object.keys(rest).length === 0 &&
      [current, previous].every((key) => KEY.test(key))
    )
      return [current, previous];
  } catch {
    // Reported by name below.
  }
  return null;
}

/**
 * The secrets a signer publish sends. The two keys guard different things, so
 * one value may not serve as both. Errors name the variable, never its value.
 */
export function signerSecrets(env) {
  const seen = new Set();
  return Object.fromEntries(
    NAMES.map((name) => {
      const keys = keysOf(env[name] ?? '');
      if (!keys) throw new Error(`${name} is missing or malformed`);
      for (const key of keys) {
        if (seen.has(key)) throw new Error(`${name} repeats another key`);
        seen.add(key);
      }
      return [name, env[name]];
    })
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(JSON.stringify(signerSecrets(process.env)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
