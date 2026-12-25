import { ApiError } from '../api';
import type { Collection, StoredRecord } from '../types';
import { exportCollection, exportFileName, type ExportFormat } from '../../domain/export';

export function downloadText(fileName: string, content: string) {
  downloadBlob(fileName, new Blob([content]));
}

/** Hands the file over and returns its address, by which the Mac app says how it ended. */
export function downloadBlob(fileName: string, content: Blob) {
  const url = URL.createObjectURL(content);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
  return url;
}

/** The Mac app says how each download ended. A browser keeps that to itself. */
type Downloads = { onEnd: (listener: (url: string, state: string) => void) => () => void };

/** Saves a file and waits until it is in its place, as far as anybody can know: `browser` means that it was only handed over. */
export async function saveFile(fileName: string, content: Blob): Promise<'saved' | 'cancelled' | 'browser'> {
  const downloads = (window as Window & { lumenDownloads?: Downloads }).lumenDownloads;
  if (!downloads) {
    downloadBlob(fileName, content);
    return 'browser';
  }
  const state = await new Promise<string>((resolve) => {
    let url = '';
    const stop = downloads.onEnd((ended, how) => {
      if (ended !== url) return;
      stop();
      resolve(how);
    });
    url = downloadBlob(fileName, content);
  });
  if (state === 'completed') return 'saved';
  if (state === 'cancelled') return 'cancelled';
  throw new ApiError('file_not_written');
}

/** The same files the server exports, built from records already on screen (a selection). */
export function downloadRecords(collection: Collection, records: StoredRecord[], format: ExportFormat) {
  downloadText(exportFileName(collection, format), exportCollection(collection, records, format));
}
