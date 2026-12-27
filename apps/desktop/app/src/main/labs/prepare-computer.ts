import { app, dialog } from 'electron';
import { CHANNEL } from '../../shared/news/entries.ts';
import { BUNDLE_ID } from '../config.ts';
import { appLanguage } from '../language.ts';
import { hasQuestion, whileOpenNow } from '../lock/state.ts';
import { computerUse } from './computer-use.ts';

export function prepareComputer(
  plain: boolean,
  refused: () => Promise<string | null>,
  choosing: () => boolean,
  changed: () => void
) {
  if (CHANNEL !== 'canary' || !app.isPackaged || !plain) return null;
  const computer = computerUse({
    bundle: BUNDLE_ID,
    packaged: app.isPackaged,
    plain,
    appData: app.getPath('appData'),
    refused,
    blocked: () => choosing() || hasQuestion(),
    changed,
    failed() {
      const vi = appLanguage() === 'vi';
      whileOpenNow(() => {
        dialog.showErrorBox(
          vi ? 'Sử dụng máy tính' : 'Computer use',
          vi
            ? 'Không thể xác nhận trạng thái. Hãy thoát Tuturuuu rồi mở lại.'
            : 'Could not confirm the session status. Quit and reopen Tuturuuu.'
        );
      }, undefined);
    },
  });
  if (computer) app.on('will-quit', computer.close);
  return computer;
}
