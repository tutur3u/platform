// Usage: electron test/storage-pictures.mjs OUT, after `bun run build` and
// `bun run build:pages`, on a computer with a screen. Everything is made up,
// and the folder of the app is thrown away. It writes pictures of the page
// "Sync and storage" into OUT: in both languages, light and dark, signed in,
// signed in with this Mac chosen, and signed out.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BaseWindow, nativeTheme } from 'electron';
import { createOwnCalls } from '../dist/main/pages/own-calls.js';
import { createSettingsPages } from '../dist/main/pages/settings-pages.js';
import { registerOwnScheme } from '../dist/main/this-mac/view.js';

const [out, language] = [process.env.PICTURES, process.env.PICTURE_LANGUAGE];
const PEOPLE = {
  account: { signedIn: true, isHere: false },
  'this-mac': { signedIn: true, isHere: true },
  'signed-out': { signedIn: false, isHere: true },
};
const TITLES = { en: 'Sync and storage', vi: 'Đồng bộ và lưu trữ' };

async function until(probe, what) {
  const end = Date.now() + 10_000;
  while (Date.now() < end) {
    if (await probe()) return;
    await sleep(50);
  }
  assert.fail(`never: ${what}`);
}

async function picturesOf(name, person) {
  const calls = createOwnCalls(
    [
      {
        names: ['settings.facts', 'appLock'],
        run: (asked) => ({
          ok: true,
          value: asked === 'appLock' ? null : { hasLumen: true, ...person },
        }),
      },
    ],
    () => true
  );
  const window = new BaseWindow({ width: 1280, height: 860, show: true });
  window.setContentSize(1280, 860);
  const settings = createSettingsPages({
    ...{ calls, openLink() {} },
    changed() {},
    opened() {},
  });
  for (const mode of ['light', 'dark']) {
    nativeTheme.themeSource = mode;
    settings.open('/settings/storage');
    await until(() => settings.view, 'Settings');
    const { view } = settings;
    window.contentView.addChildView(view);
    view.setBounds({ x: 0, y: 0, width: 1280, height: 860 });
    const run = (code) => view.webContents.executeJavaScript(code);
    await until(async () => {
      const text = await run('document.body.innerText');
      return text.includes(TITLES[language]) && (await run(LINES)) === 29;
    }, 'the 29 lines');
    for (const part of ['top', 'end']) {
      if (part === 'end')
        await run(
          `document.querySelector('.settings-shell-page li:last-child').scrollIntoView({ block: 'end' })`
        );
      await sleep(500);
      const image = await view.webContents.capturePage();
      const file = `storage-${language}-${mode}-${name}-${part}.png`;
      writeFileSync(join(out, file), image.toPNG());
      console.log(`ok    ${file}`);
    }
    window.contentView.removeChildView(view);
    settings.close();
  }
  window.destroy();
}
const LINES = `document.querySelectorAll('.settings-shell-page li').length`;

if (language) {
  const root = mkdtempSync(join(tmpdir(), 'storage-pictures-'));
  app.setPath('userData', join(root, 'app'));
  app.commandLine.appendSwitch('lang', language);
  app.enableSandbox();
  registerOwnScheme();
  app.on('window-all-closed', () => {});
  const end = (code) => {
    rmSync(root, { recursive: true, force: true });
    app.exit(code);
  };
  setTimeout(() => {
    console.log('RED   too slow');
    end(1);
  }, 90_000);
  app
    .whenReady()
    .then(async () => {
      for (const [name, person] of Object.entries(PEOPLE))
        await picturesOf(name, {
          ...person,
          apps: ['notes', 'chat', 'contacts', 'tools'],
        });
      end(0);
    })
    .catch((error) => {
      console.log(`RED   ${error.stack}`);
      end(1);
    });
} else {
  // The language of a page is fixed when the app starts, so each has its own.
  const folder = process.argv.at(-1);
  mkdirSync(folder, { recursive: true });
  const done = Object.keys(TITLES).map((one) => {
    const env = { ...process.env, PICTURES: folder, PICTURE_LANGUAGE: one };
    const { status } = spawnSync(process.execPath, [import.meta.filename], {
      ...{ env, stdio: 'inherit' },
    });
    return status === 0;
  });
  console.log(done.every(Boolean) ? 'RESULT GREEN' : 'RESULT RED');
  app.exit(done.every(Boolean) ? 0 : 1);
}
