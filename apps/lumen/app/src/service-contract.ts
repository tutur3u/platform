/** Both native consumers verify this against the independently reviewed build record. */
export const contract = {
  readFormats: [23],
  writeFormat: 23,
  features: ['chat', 'models', 'settings', 'web-state'],
  protections: ['refuse-missing-database', 'refuse-newer-format'],
} as const;

function exact(values: unknown, expected: (number | string)[]) {
  return Array.isArray(values) && values.length === expected.length && expected.every(item => values.includes(item));
}

/** Keep the implementation requirements independent of the advertised metadata. */
export function requireContract(input: unknown, format: number) {
  const value = input as Record<string, unknown>;
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 4 ||
      format !== 23 || value.writeFormat !== format || !exact(value.readFormats, [format]) ||
      !exact(value.features, ['chat', 'models', 'settings', 'web-state']) ||
      !exact(value.protections, ['refuse-missing-database', 'refuse-newer-format'])) {
    throw new Error('Unsupported service contract');
  }
}
