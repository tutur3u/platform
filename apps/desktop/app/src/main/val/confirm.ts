import { type BaseWindow, dialog } from 'electron';
import { appLanguage } from '../language.ts';
import { whileOpen } from '../lock/state.ts';
import type { ValService } from './actions.ts';

const en = {
  cancel: 'Cancel',
  remove: 'Delete key',
  removeTitle: 'Delete your Val key from this Mac?',
  removeDetail: 'This does not cancel the key at RMIT.',
};
const vi: typeof en = {
  cancel: 'Hủy',
  remove: 'Xóa khóa',
  removeTitle: 'Xóa khóa Val khỏi máy Mac này?',
  removeDetail: 'Thao tác này không hủy khóa tại RMIT.',
};

export function confirmVal(
  window: () => BaseWindow | null
): ValService['confirm'] {
  return (_action, signal) =>
    whileOpen(async (lock) => {
      const parent = window();
      if (!parent || signal.aborted) return false;
      const t = appLanguage() === 'vi' ? vi : en;
      const result = await dialog.showMessageBox(parent, {
        type: 'question',
        message: t.removeTitle,
        detail: t.removeDetail,
        buttons: [t.cancel, t.remove],
        defaultId: 0,
        cancelId: 0,
        signal: AbortSignal.any([lock, signal]),
      });
      return !signal.aborted && result.response === 1;
    }, false);
}
