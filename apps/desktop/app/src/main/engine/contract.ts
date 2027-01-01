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

export function admitsNativeService(
  meta: unknown,
  offline: boolean,
  /** Whether this app asked for Lumen's own work. The engine has to say the same. */
  works = false
): boolean {
  return (
    object(meta) &&
    meta.desktopService === 1 &&
    // One with the switch begins closed, and one without goes by its start.
    (offline
      ? exactly(meta.features, ['keys', 'offline'])
      : exactly(meta.features, ['keys']) ||
        exactly(meta.features, ['keys', 'offline-switch'])) &&
    meta.background === works &&
    meta.format === nativeContract.writeFormat &&
    compatible(meta.contract)
  );
}

// The service sends Response.json. Reject any encoding that loses information
// during parsing, including duplicate keys at any depth.
export function readMetadata(raw: string): Record<string, unknown> {
  const meta: unknown = JSON.parse(raw);
  if (!object(meta) || JSON.stringify(meta) !== raw)
    throw new Error('Invalid service metadata');
  return meta;
}

export type Session = {
  origin: string;
  /** Only the main process authenticates requests to the service. */
  secret: string;
  /** What the running engine calls itself, for example 0.7.0. */
  version?: string;
  readonly contract?: unknown;
  readonly launch?: {
    readonly home: string;
    readonly offline: boolean;
    readonly recovery?: { recoveries?: unknown };
  };
};
