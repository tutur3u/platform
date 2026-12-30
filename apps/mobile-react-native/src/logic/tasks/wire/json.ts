// Delegates to shared JSON and timestamp parsers.

import {
  asFlexibleInt,
  asNonEmptyTrimmedString,
  asNullableBoolean,
  asNullableInt,
  asNullableString,
  asTrimmedString,
  asUniqueIdList,
  expectRecord,
  isRecord,
  requireNonEmptyRawString,
  requireNonEmptyTrimmedString,
  requireStringField,
  type JsonRecord,
} from '../../shared/json';
import { parseTimestamp } from '../../shared/timestamp';

export {
  requireNonEmptyRawString,
  requireNonEmptyTrimmedString,
  requireStringField,
};

export function isJsonObject(value: unknown): value is JsonRecord {
  return isRecord(value);
}

export function requireJsonObject(value: unknown, context: string): JsonRecord {
  return expectRecord(value, context);
}

export function readString(value: unknown): string | null {
  return asNullableString(value);
}

export function readTrimmedString(value: unknown): string | null {
  return asTrimmedString(value);
}

export function readNonEmptyTrimmedString(value: unknown): string | null {
  return asNonEmptyTrimmedString(value);
}

export function readBool(value: unknown): boolean | null {
  return asNullableBoolean(value);
}

export function readInt(value: unknown): number | null {
  return asNullableInt(value);
}

export function readFlexibleInt(value: unknown): number | null {
  return asFlexibleInt(value);
}

export function readDate(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  return parseTimestamp(value);
}

export function readUniqueIdList(value: unknown): string[] {
  return asUniqueIdList(value);
}
