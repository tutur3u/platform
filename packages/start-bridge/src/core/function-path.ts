/**
 * How a request path relates to a Start server-function base.
 *
 * - `function`: the path is the base or below it, spelled exactly as clients
 *   send it.
 * - `noncanonical`: another spelling of the base (encoding, letter case,
 *   separators or dot segments). Clients never send it; callers refuse it.
 * - `other`: the path is not a function path in any spelling.
 */
export type FunctionPathKind = 'function' | 'noncanonical' | 'other';

const MAX_DECODE_ROUNDS = 8;

function underBase(path: string, base: string) {
  return path === base || path.startsWith(`${base}/`);
}

function decodeOnce(path: string) {
  return path.replace(/%([0-9a-f]{2})/giu, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16))
  );
}

function resolveDots(path: string) {
  try {
    return new URL(path, 'http://function-path.invalid').pathname;
  } catch {
    return path;
  }
}

/** Every normalized spelling of `path`, raw form first. */
function normalizedForms(path: string) {
  const forms = new Set<string>();
  let current = path;
  for (let round = 0; round < MAX_DECODE_ROUNDS; round++) {
    const collapsed = current.replace(/\\/gu, '/').replace(/\/{2,}/gu, '/');
    for (const form of [current, collapsed, resolveDots(collapsed)])
      forms.add(form.toLowerCase());
    const next = decodeOnce(resolveDots(collapsed));
    if (next === current) break;
    current = next;
  }
  return forms;
}

/** Classifies `path` (app-relative, base already stripped) against `base`. */
export function classifyFunctionPath(
  path: string,
  base: string
): FunctionPathKind {
  if (underBase(path, base)) return 'function';
  const folded = base.toLowerCase();
  for (const form of normalizedForms(path))
    if (underBase(form, folded)) return 'noncanonical';
  return 'other';
}

/**
 * The strictest classification of `path` across several function bases:
 * `function` if any base owns it as spelled, else `noncanonical` if another
 * spelling reaches one, else `other`.
 */
export function classifyFunctionPathForBases(
  path: string,
  bases: readonly (string | undefined)[]
): FunctionPathKind {
  let kind: FunctionPathKind = 'other';
  for (const base of bases) {
    if (!base) continue;
    const next = classifyFunctionPath(path, base);
    if (next === 'function') return 'function';
    if (next === 'noncanonical') kind = 'noncanonical';
  }
  return kind;
}
