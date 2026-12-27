import type { Collection, StoredRecord } from '../types';
import { exportCollection, exportFileName, type ExportFormat } from '../../domain/export';

export function downloadText(fileName: string, content: string) {
  downloadBlob(fileName, new Blob([content]));
}

export function downloadBlob(fileName: string, content: Blob) {
  const url = URL.createObjectURL(content);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** The same files the server exports, built from records already on screen (a selection). */
export function downloadRecords(collection: Collection, records: StoredRecord[], format: ExportFormat) {
  downloadText(exportFileName(collection, format), exportCollection(collection, records, format));
}
