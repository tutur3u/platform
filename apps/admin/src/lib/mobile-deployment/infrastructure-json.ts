import type { InfrastructureJsonValue } from '@tuturuuu/internal-api/infrastructure/types';

function toInfrastructureJsonValue(value: unknown): InfrastructureJsonValue {
  if (value == null) {
    return null;
  }

  if (typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : String(value);
  }

  if (Array.isArray(value)) {
    return value.map((entry) => toInfrastructureJsonValue(entry));
  }

  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        toInfrastructureJsonValue(entry),
      ])
    );
  }

  return String(value);
}

export function toInfrastructureMetadata(
  metadata: Record<string, unknown> | null | undefined
): Record<string, InfrastructureJsonValue> {
  return toInfrastructureJsonValue(metadata ?? {}) as Record<
    string,
    InfrastructureJsonValue
  >;
}
