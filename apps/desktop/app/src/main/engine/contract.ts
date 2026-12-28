// Only the authenticated main process admits a session. The engine cannot
// select additional routes or lift a restriction by advertising more features.
export const nativeContract = Object.freeze({
  readFormats: Object.freeze([23]),
  writeFormat: 23,
  features: Object.freeze(['chat', 'models', 'settings', 'web-state']),
  protections: Object.freeze([
    'refuse-missing-database',
    'refuse-newer-format',
  ]),
});

type Fields = Record<string, unknown>;
function object(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function exactly(input: unknown, expected: readonly (number | string)[]) {
  return (
    Array.isArray(input) &&
    input.length === expected.length &&
    expected.every((entry) => input.includes(entry))
  );
}

export function compatible(value: unknown): boolean {
  return (
    object(value) &&
    Object.keys(value).length === Object.keys(nativeContract).length &&
    Object.keys(nativeContract).every((key) => Object.hasOwn(value, key)) &&
    value.writeFormat === nativeContract.writeFormat &&
    exactly(value.readFormats, nativeContract.readFormats) &&
    exactly(value.features, nativeContract.features) &&
    exactly(value.protections, nativeContract.protections)
  );
}

export function admitsNativeService(meta: unknown): boolean {
  return (
    object(meta) &&
    meta.desktopService === 1 &&
    meta.background === false &&
    meta.format === nativeContract.writeFormat &&
    compatible(meta.contract)
  );
}
