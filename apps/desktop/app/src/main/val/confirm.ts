import { type BaseWindow, dialog } from 'electron';
import { appLanguage } from '../language.ts';
import { freeName } from '../../shared/ai-models.ts';
import { whileOpen } from '../lock/state.ts';
import type { ValService } from './actions.ts';

const en = {
  cancel: 'Cancel',
  remove: 'Delete key',
  removeTitle: 'Delete your Val key from this Mac?',
  name: (name: string) => `Name: “${name}”`,
  numbered: (n: number) => `Key ${n}`,
  removeDetail: 'This does not cancel the key at RMIT.',
};
const vi: typeof en = {
  cancel: 'Hủy',
  remove: 'Xóa khóa',
  removeTitle: 'Xóa khóa Val khỏi máy Mac này?',
  name: (name) => `Tên: “${name}”`,
  numbered: (n) => `Khóa ${n}`,
  removeDetail: 'Thao tác này không hủy khóa tại RMIT.',
};

export function confirmVal(
  window: () => BaseWindow | null
): ValService['confirm'] {
  return ({ label, others }, signal) =>
    whileOpen(async (lock) => {
      const parent = window();
      if (!parent || signal.aborted) return false;
      const t = appLanguage() === 'vi' ? vi : en;
      const result = await dialog.showMessageBox(parent, {
        type: 'question',
        message: t.removeTitle,
        detail: `${t.name(label || freeName(others, t.numbered))}\n\n${t.removeDetail}`,
        buttons: [t.cancel, t.remove],
        defaultId: 0,
        cancelId: 0,
        signal: AbortSignal.any([lock, signal]),
      });
      return !signal.aborted && result.response === 1;
    }, false);
}
