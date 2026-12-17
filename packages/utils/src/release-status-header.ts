// The fields every `<platform>.json` beta status document starts with.

export type ReleaseStatusHeader = {
  version: string;
  build: number;
  status: Record<string, unknown>;
};

// Accepts only a well-formed beta status for the expected platform and store,
// so a malformed or foreign file reads as "unavailable".
export function readReleaseStatusHeader(
  document: unknown,
  platform: string,
  store: string
): ReleaseStatusHeader | null {
  if (!document || typeof document !== 'object' || Array.isArray(document))
    return null;
  const status = document as Record<string, unknown>;
  const { version, build } = status;
  if (
    status.schema !== 1 ||
    status.platform !== platform ||
    status.channel !== 'beta' ||
    status.store !== store ||
    typeof version !== 'string' ||
    !/^\d+\.\d+\.\d+$/.test(version) ||
    typeof build !== 'number' ||
    !Number.isSafeInteger(build) ||
    build <= 0
  )
    return null;
  return { version, build, status };
}
