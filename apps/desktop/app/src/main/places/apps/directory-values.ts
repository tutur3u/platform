import type { Fields, Why } from '../../../shared/places/contract.ts';

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid record');
  }
  return value as Record<string, unknown>;
}

export function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error('Invalid list');
  return value;
}

export function id(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)
  ) {
    throw new Error('Invalid identifier');
  }
  return value;
}

export function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('Invalid count');
  }
  return value;
}

export function text(value: unknown): string {
  if (value == null) return '';
  if (typeof value !== 'string') throw new Error('Invalid text');
  return value;
}

export function fixed(key: unknown, fields: Fields) {
  const locked: Record<string, Why> = {};
  for (const name of Object.keys(fields)) locked[name] = 'not-yet';
  return { id: id(key), fields, locked, inTrash: false };
}

export function scoped(value: unknown, workspace: string) {
  const row = object(value);
  if (row.ws_id !== workspace) throw new Error('Unexpected workspace');
  return row;
}
