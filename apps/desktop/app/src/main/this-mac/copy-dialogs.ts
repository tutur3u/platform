import type { OpenDialogOptions, SaveDialogOptions } from 'electron';
import { isoDate } from '../../page/dates.ts';
import type { ForOthers } from './for-others.ts';
import type { MessageText } from './message-text.ts';

export function exportBox(
  kind: 'jsonl' | ForOthers,
  t: MessageText
): SaveDialogOptions {
  return {
    defaultPath: `Tuturuuu ${isoDate(new Date())}.${kind}`,
    message: t.exportHint,
    filters: [{ name: 'Tuturuuu', extensions: [kind] }],
  };
}

export function importBox(): OpenDialogOptions {
  return {
    properties: ['openFile'],
    filters: [{ name: 'Tuturuuu', extensions: ['jsonl', 'vcf'] }],
  };
}
