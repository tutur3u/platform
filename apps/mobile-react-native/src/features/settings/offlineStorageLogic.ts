import type { Locale } from '../../l10n';
import { parseTimestamp } from '../../logic/shared/timestamp';
import type { SorbetHueName } from '../../ui';
import type {
  CacheStorageCategory,
  OfflineCacheInventory,
  OfflineModuleId,
  OfflineProductId,
  OfflineStoredItemRecord,
} from './partsTypes';

export const ALLOWED_CACHE_MAX_BYTES: readonly number[] = [
  100 * 1024 * 1024,
  250 * 1024 * 1024,
  500 * 1024 * 1024,
  1024 * 1024 * 1024,
];

export const OFFLINE_CORE_PRODUCT_IDS: readonly OfflineModuleId[] = [
  'finance',
  'inventory',
  'tasks',
  'calendar',
];

export const OFFLINE_MODULE_ROUTE_IDS: readonly OfflineModuleId[] = [
  'finance',
  'inventory',
  'tasks',
  'calendar',
];

export const OFFLINE_APP_SETTINGS_MODULE_IDS: readonly OfflineModuleId[] = [
  'tasks',
  'calendar',
  'finance',
];

export const CACHE_STORAGE_CATEGORIES: readonly CacheStorageCategory[] = [
  'mailMedia',
  'mail',
  'messages',
  'tasks',
  'calendar',
  'finance',
  'other',
];

export const CACHE_CATEGORY_HUE: Readonly<
  Record<CacheStorageCategory, SorbetHueName>
> = {
  mailMedia: 'blue',
  mail: 'teal',
  messages: 'purple',
  tasks: 'green',
  calendar: 'orange',
  finance: 'pink',
  other: 'gray',
};

export function isValidOfflineModuleId(
  value: string
): value is OfflineModuleId {
  return (OFFLINE_MODULE_ROUTE_IDS as readonly string[]).includes(value);
}

export function hasOfflineAppSettingsLink(moduleId: OfflineModuleId): boolean {
  return (OFFLINE_APP_SETTINGS_MODULE_IDS as readonly string[]).includes(
    moduleId
  );
}

export function isOfflineModuleId(id: OfflineProductId): id is OfflineModuleId {
  return isValidOfflineModuleId(id);
}

export function formatStorageBytes(
  bytes: number,
  locale: Locale = 'en'
): string {
  const safeBytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  const units = ['B', 'KB', 'MB', 'GB'] as const;
  let value = safeBytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const digits = unitIndex === 0 || value >= 100 ? 0 : 1;
  try {
    const formatted = new Intl.NumberFormat(locale, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
    return `${formatted} ${units[unitIndex]}`;
  } catch {
    return `${value.toFixed(digits)} ${units[unitIndex]}`;
  }
}

export function offlineCollectionLabel(
  namespace: string,
  moduleId: string
): string {
  let name = namespace.startsWith(`${moduleId}.`)
    ? namespace.slice(moduleId.length + 1)
    : namespace;
  name = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[._-]+/g, ' ')
    .trim()
    .toLowerCase();
  if (name.length === 0) return namespace;
  return `${name[0]!.toUpperCase()}${name.slice(1)}`;
}

export function totalInventoryLogicalBytes(
  inventory: OfflineCacheInventory
): number {
  if (
    typeof inventory.logicalBytes === 'number' &&
    Number.isFinite(inventory.logicalBytes)
  ) {
    return Math.max(0, inventory.logicalBytes);
  }
  return inventory.namespaces.reduce(
    (sum, row) => sum + Math.max(0, row.logicalBytes),
    0
  );
}

export function resolveStoredItemLabel(
  record: OfflineStoredItemRecord
): string {
  for (const key of ['name', 'title', 'summary', 'display_name']) {
    const value = record.payload[key];
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return record.id;
}

export function measurePayloadBytes(record: OfflineStoredItemRecord): number {
  if (
    typeof record.payloadBytes === 'number' &&
    Number.isFinite(record.payloadBytes)
  ) {
    return Math.max(0, record.payloadBytes);
  }
  const serialized = JSON.stringify(record.payload);
  let bytes = 0;
  for (let i = 0; i < serialized.length; i += 1) {
    const code = serialized.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

export function calculateUsagePercent(
  bytes: number,
  limitBytes: number
): number {
  if (!Number.isFinite(limitBytes) || limitBytes <= 0) return 0;
  if (!Number.isFinite(bytes) || bytes <= 0) return 0;
  return Math.min(100, Math.round((100 * bytes) / limitBytes));
}

export function formatOfflineTimestamp(
  value: string | Date | null | undefined,
  locale: Locale = 'en'
): string {
  if (!value) return '';
  const date =
    value instanceof Date
      ? Number.isNaN(value.getTime())
        ? null
        : value
      : parseTimestamp(value);
  if (date === null) return typeof value === 'string' ? value : '';
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

export function formatShortTime(
  value: string | Date | null | undefined,
  locale: Locale = 'en'
): string {
  if (!value) return '';
  const date =
    value instanceof Date
      ? Number.isNaN(value.getTime())
        ? null
        : value
      : parseTimestamp(value);
  if (date === null) return typeof value === 'string' ? value : '';
  try {
    return new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString();
  }
}
