import type { Collection, StoredRecord } from '../db/store';

export const EXPORT_FORMATS = ['json', 'csv'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

// Mirrors SPREADSHEET_FORMULA_TRIGGER in packages/utils/src/csv-safe.ts of the
// platform repository, whose CSV check fails when the two copies differ.
const SPREADSHEET_FORMULA_TRIGGER =
  /^[\s\u00a0\ufeff\p{Cc}\p{Cf}]*[=+\-@\t\r\n\uff1d\uff0b\uff0d\uff20]/u;

/**
 * Spreadsheets run cells that start like a formula. Record text can come from a
 * model, so such cells are prefixed to stay text.
 */
export function csvCell(value: unknown) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && SPREADSHEET_FORMULA_TRIGGER.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function exportCollection(
  collection: Collection,
  records: StoredRecord[],
  format: ExportFormat
) {
  if (format === 'json') {
    return `${JSON.stringify(
      {
        collection: { name: collection.name, fields: collection.fields },
        records: records.map((record) => record.data),
      },
      null,
      2
    )}\n`;
  }
  const header = collection.fields.map((field) => csvCell(field.label)).join(',');
  const rows = records.map((record) =>
    collection.fields.map((field) => csvCell(record.data[field.key])).join(',')
  );
  // The byte order mark makes Excel read Vietnamese text correctly.
  return `﻿${[header, ...rows].join('\r\n')}\r\n`;
}

export function exportFileName(collection: Collection, format: ExportFormat) {
  const slug = collection.name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replaceAll('đ', 'd')
    .replaceAll('Đ', 'D')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return `${slug || 'collection'}.${format}`;
}
