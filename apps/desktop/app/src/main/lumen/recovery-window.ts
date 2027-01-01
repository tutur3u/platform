import { type BaseWindow, BrowserWindow, shell } from 'electron';
import { isLocked, onLockNews } from '../lock/state.ts';
import { refusals, type Notice, type Tell } from './recovery.ts';

const labels = {
  en: {
    title: 'Lumen recovered your data',
    detail:
      'The last change before the crash may be missing. Lumen kept a copy of the original files.',
    error: 'Lumen couldn’t start',
    unavailable: 'This copy is no longer available in its original folder.',
    show: 'Show the copy',
    dismiss: 'Dismiss',
  },
  vi: {
    title: 'Lumen đã khôi phục dữ liệu',
    detail:
      'Thay đổi cuối cùng trước khi xảy ra sự cố có thể bị mất. Lumen đã giữ một bản sao của các tệp gốc.',
    error: 'Lumen không thể khởi động',
    unavailable: 'Bản sao này không còn trong thư mục ban đầu.',
    show: 'Xem bản sao',
    dismiss: 'Đóng',
  },
};

export function noticePage(
  kind: Notice,
  language: keyof typeof labels,
  count: number,
  unavailable = false
) {
  const words = labels[language];
  const title = kind === 'copy_kept' ? words.title : words.error;
  const description =
    kind === 'copy_kept' ? words.detail : refusals[kind][language];
  const actions = Array.from(
    { length: count },
    (_, i) =>
      '<a href="https://recovery.invalid/' +
      i +
      '">' +
      words.show +
      (count > 1 ? ' ' + (i + 1) : '') +
      '</a>'
  ).join('');
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${title}</title><style>
:root{color-scheme:light dark;font:14px/1.5 system-ui}
body{margin:20px 24px;color:CanvasText;background:Canvas}
h1{margin:0;font-size:17px;font-weight:600}
p{margin:8px 0 18px}
nav{display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end}
a{color:CanvasText;border:1px solid GrayText;text-decoration:none;border-radius:8px;padding:6px 13px;font-weight:500}
a:hover{background:ButtonFace}
a:focus-visible{outline:2px solid Highlight;outline-offset:2px}
a:last-child{color:Canvas;background:CanvasText;border-color:CanvasText}
</style></head><body><main role="status"><h1>${title}</h1><p>${unavailable ? words.unavailable : description}</p></main>
<nav><a href="https://recovery.invalid/dismiss">${words.dismiss}</a>${actions}</nav></body></html>`;
}

export function recoveryWindow(
  parent: () => BaseWindow | undefined,
  language: () => keyof typeof labels
): Tell {
  let last: BrowserWindow | undefined;
  return (kind, copies, current, ended) => {
    const owner = parent();
    const active = () =>
      !!owner &&
      !owner.isDestroyed() &&
      owner === parent() &&
      !isLocked() &&
      current();
    if (!owner || !active()) return false;
    last?.destroy();
    const win = new BrowserWindow({
      parent: owner,
      modal: false,
      show: false,
      width: 460,
      height: 184,
      useContentSize: true,
      autoHideMenuBar: true,
      minimizable: false,
      fullscreenable: false,
      webPreferences: {
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
        partition: 'desktop-recovery',
        devTools: false,
        webgl: false,
      },
    });
    const shown = Promise.withResolvers<boolean>();
    last = win;
    const close = () => {
      if (!win.isDestroyed()) win.destroy();
    };
    const off = onLockNews(() => {
      if (!active()) close();
    });
    ended?.addEventListener('abort', close, { once: true });
    owner.once('closed', close);
    win.once('closed', () => {
      shown.resolve(false);
      off();
      ended?.removeEventListener('abort', close);
      owner.removeListener('closed', close);
      if (last === win) last = undefined;
    });
    const page = win.webContents;
    page.session.setPermissionRequestHandler((_contents, _permission, done) =>
      done(false)
    );
    page.setWindowOpenHandler(() => ({ action: 'deny' }));
    const load = (unavailable = false) => {
      void win
        .loadURL(
          'data:text/html;charset=utf-8,' +
            encodeURIComponent(
              noticePage(kind, language(), copies.length, unavailable)
            )
        )
        .catch(close);
    };
    page.on('will-navigate', (event) => {
      event.preventDefault();
      if (!active() || event.url === 'https://recovery.invalid/dismiss')
        return close();
      const reveal = copies.find(
        (_, i) => event.url === 'https://recovery.invalid/' + i
      );
      if (!reveal) return;
      const path = reveal();
      if (!active()) return close();
      if (path) shell.showItemInFolder(path);
      else load(true);
    });
    win.once('ready-to-show', () => {
      if (!active()) return close();
      win.showInactive();
      shown.resolve(true);
    });
    load();
    return shown.promise;
  };
}
