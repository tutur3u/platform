/** Only these version formats may reach About or its clipboard text. */
export function versionOf(value: unknown): string | null {
  return typeof value === 'string' &&
    value.length <= 64 &&
    /^\d+\.\d+\.\d+(?:\.\d+|\.\d{6}\.\d{4})?(?:-(?:alpha|beta|rc|canary|nightly|dev|electron|node)(?:[.-]\d+)*)?$/u.test(
      value
    )
    ? value
    : null;
}

/** Electron marks its own V8 with a hash. No other version may end in one. */
export function v8Of(value: unknown): string | null {
  return typeof value === 'string' &&
    value.length <= 64 &&
    /^\d+\.\d+\.\d+(?:\.\d+)?(?:-electron\.[a-f0-9]{1,40})?$/u.test(value)
    ? value
    : null;
}

/** A whole number, or a small build between two of them, such as 18.1. */
export function buildNumber(value: unknown): number | null {
  return typeof value === 'number' &&
    value > 0 &&
    value <= Number.MAX_SAFE_INTEGER &&
    /^\d+(?:\.[1-9])?$/u.test(String(value))
    ? value
    : null;
}

export function revision(value: unknown): string | null {
  return typeof value === 'string' && /^[a-f0-9]{40}$/u.test(value)
    ? value
    : null;
}

/** The build record is UTC. Reject dates that JavaScript silently rolls over. */
export function buildTime(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/u.test(value)
  )
    return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) &&
    date.toISOString() === value.replace('Z', '.000Z')
    ? value
    : null;
}

export function systemOf(value: unknown): string | null {
  return typeof value === 'string' &&
    value.length <= 64 &&
    /^(macOS|Windows|Linux)(?: \d+(?:\.\d+){1,3})? \((arm64|x64|ia32|arm|riscv64)\)$/u.test(
      value
    )
    ? value
    : null;
}
