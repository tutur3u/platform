import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { type BaseWindow, BrowserWindow, session } from 'electron';
import { appLanguage } from '../language.ts';

const token = /^[A-Za-z0-9._~+\/-]+=*$/;

function keyDocument() {
  const language = appLanguage();
  const vi = language === 'vi';
  const title = vi ? 'Khóa RMIT Val' : 'RMIT Val key';
  const notice = vi
    ? 'Khóa được lưu ở dạng mã hóa trên máy Mac này, được macOS Keychain bảo vệ, và không lưu trên máy chủ của Tuturuuu.'
    : "Your key is kept encrypted on this Mac, protected by macOS Keychain, and is not on Tuturuuu's servers.";
  const format = vi
    ? 'Nhập khóa Val không có dấu cách, tối đa 4096 ký tự'
    : 'Enter a Val key without spaces, up to 4096 characters';
  return `<!doctype html>
<html lang="${language}">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<title>${title}</title>
<style>
:root { color-scheme: light dark; }
body { margin: 20px; background: Canvas; color: CanvasText; font: 13px/18px system-ui; }
label { font-size: 15px; font-weight: 600; }
input { box-sizing: border-box; width: 100%; margin: 10px 0 4px; padding: 6px 8px; font: 13px/18px ui-monospace, monospace; }
footer { display: flex; justify-content: end; gap: 8px; margin-top: 16px; }
button { padding: 4px 12px; font: inherit; }
</style>
<form autocomplete="off">
<label for="key">${title}</label>
<input id="key" type="password" placeholder="${vi ? 'Nhập khóa' : 'Enter key'}" required autofocus autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" draggable="false" pattern="(?=.{1,4096}$)[A-Za-z0-9._~+\\/\\-]+=*" title="${format}" aria-describedby="format notice">
<small id="format">${format}</small>
<p id="notice">${notice}</p>
<footer><button type="button" id="cancel">${vi ? 'Hủy' : 'Cancel'}</button>
<button type="submit">${vi ? 'Lưu khóa' : 'Save key'}</button></footer>
</form></html>`;
}

/** The caller combines lock and route cancellation and clears the returned buffer after use. */
export function askValKey(
  parent: BaseWindow,
  signal: AbortSignal
): Promise<Buffer | null> {
  if (signal.aborted || parent.isDestroyed()) return Promise.resolve(null);
  const url = `data:text/html;charset=utf-8,${encodeURIComponent(keyDocument())}`;
  const partition = `val-key-${randomUUID()}`;
  const isolated = session.fromPartition(partition, { cache: false });
  isolated.webRequest.onBeforeRequest((details, reply) =>
    reply({ cancel: details.url !== url })
  );
  isolated.setPermissionCheckHandler(() => false);
  isolated.setPermissionRequestHandler((_page, _permission, reply) =>
    reply(false)
  );
  const sheet = new BrowserWindow({
    parent,
    modal: true,
    show: false,
    width: 460,
    height: 270,
    useContentSize: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    webPreferences: {
      partition,
      preload: fileURLToPath(
        new URL('../../preload/val-key.cjs', import.meta.url)
      ),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      devTools: false,
      spellcheck: false,
    },
  });
  const page = sheet.webContents;
  return new Promise((resolve) => {
    let finished = false;
    const cancel = () => finish(null);
    function finish(key: Buffer | null) {
      if (finished) return;
      finished = true;
      signal.removeEventListener('abort', cancel);
      parent.off('close', cancel);
      parent.off('closed', cancel);
      if (!sheet.isDestroyed()) sheet.destroy();
      if (signal.aborted || parent.isDestroyed()) {
        key?.fill(0);
        resolve(null);
      } else resolve(key);
    }
    signal.addEventListener('abort', cancel, { once: true });
    parent.once('close', cancel);
    parent.once('closed', cancel);
    sheet.once('closed', cancel);
    page.once('render-process-gone', cancel);
    page.once('destroyed', cancel);
    page.once('preload-error', cancel);
    page.once('did-navigate-in-page', cancel);
    page.on('will-navigate', (event) => {
      event.preventDefault();
      cancel();
    });
    page.setWindowOpenHandler(() => ({ action: 'deny' }));
    page.once('did-finish-load', () => {
      if (finished || page.getURL() !== url) return cancel();
      page.once('did-start-navigation', cancel);
      page.ipc.once('val-key:done', (event, value: unknown) => {
        if (
          finished ||
          signal.aborted ||
          parent.isDestroyed() ||
          event.sender !== page ||
          event.senderFrame !== page.mainFrame ||
          page.mainFrame.url !== url ||
          typeof value !== 'string' ||
          value.length > 4096 ||
          !token.test(value)
        )
          return cancel();
        finish(Buffer.from(value, 'ascii'));
      });
      sheet.show();
    });
    if (signal.aborted || parent.isDestroyed()) return cancel();
    page.loadURL(url).catch(cancel);
  });
}
