/**
 * Parses a typed checkpoint balance. `Number('')` is 0, so a blank field is
 * reported as missing instead of being recorded as an empty wallet.
 */
export function parseCheckpointAmount(value: string | undefined) {
  if (!value?.trim()) return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}
