import { app, dialog } from 'electron';
import { hearFaults } from './closing.ts';
import { appLanguage } from './language.ts';

const en = {
  message: 'Something in Tuturuuu stopped working',
  detail:
    'Quit Tuturuuu and open it again. What is saved stays as it is, and it asks before anything unsaved is lost.',
  quit: 'Quit Tuturuuu',
  later: 'Not now',
};
const vi: typeof en = {
  message: 'Một phần của Tuturuuu đã ngừng hoạt động',
  detail:
    'Hãy thoát rồi mở lại Tuturuuu. Những gì đã lưu vẫn được giữ nguyên, và ứng dụng sẽ hỏi trước khi bỏ nội dung chưa lưu.',
  quit: 'Thoát Tuturuuu',
  later: 'Để sau',
};

/** It asks, as only the person knows what is not saved yet. */
async function tell() {
  await app.whenReady();
  const words = appLanguage() === 'vi' ? vi : en;
  const { response } = await dialog.showMessageBox({
    type: 'error',
    message: words.message,
    detail: words.detail,
    buttons: [words.quit, words.later],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) app.quit();
}

hearFaults(process, tell);
