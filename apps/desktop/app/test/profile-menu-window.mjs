// Usage: electron test/profile-menu-window.mjs [folder for pictures], after
// `bun run build`, on a computer with a screen. Opens the menu of a made-up
// person beside a sidebar that is only a coloured block, in windows of several
// sizes, and measures where it lies.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app, BaseWindow, nativeTheme, View } from 'electron';

const pictures = process.argv.at(-1)?.endsWith('.mjs')
  ? null
  : process.argv.at(-1);
const folder = mkdtempSync(join(tmpdir(), 'profile-menu-window-'));
app.setPath('userData', folder);
app.commandLine.appendSwitch('use-mock-keychain');
const say = (text) => process.stdout.write(`${text}\n`);
const stop = setTimeout(() => {
  say('RESULT RED too slow');
  app.exit(1);
}, 40_000);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let failed = false;
const check = (name, isRight, found = '') => {
  failed ||= !isRight;
  say(`${isRight ? 'ok   ' : 'RED  '} ${name}${isRight ? '' : `: ${found}`}`);
};

/** Its name, the window, the sidebar, and whether both have room. */
const SIZES = [
  ['folded', [1100, 700], 56, true],
  ['open', [1100, 700], 256, true],
  ['small and folded', [480, 480], 56, true],
  ['small and open', [480, 480], 256, false],
];

app.whenReady().then(async () => {
  try {
    const { openProfileMenu } =
      await import('../dist/main/profile/menu-view.js');
    for (const theme of ['light', 'dark'])
      for (const [name, [width, height], sidebar, hasRoom] of SIZES) {
        nativeTheme.themeSource = theme;
        const window = new BaseWindow({
          ...{ width, height, show: true, useContentSize: true },
          backgroundColor: theme === 'dark' ? '#18151c' : '#fffbfa',
        });
        const size = window.getContentBounds();
        const bar = new View();
        bar.setBackgroundColor(theme === 'dark' ? '#3a3241' : '#f0e1dd');
        bar.setBounds({ x: 0, y: 0, width: sidebar, height: size.height });
        window.contentView.addChildView(bar);
        const row = { x: 8, y: size.height - 50, width: sidebar - 16 };
        const menu = openProfileMenu({
          ...{ stage: window.contentView, size, beside: sidebar },
          row: { ...row, height: 38 },
          language: 'en',
          has: { news: true, settings: true },
          profile: {
            ...{ name: 'Mai Nguyễn', email: 'mai@example.com' },
            ...{ picture: '', unread: 3 },
          },
          now: () => ({ hasNews: true }),
          choose() {},
          closed() {},
        });
        await wait(600);
        const page = menu.view.webContents;
        const card = await page.executeJavaScript(
          `(() => { const { left, right, top, bottom } = document.querySelector('main').getBoundingClientRect(); return { left, right, top, bottom }; })()`
        );
        const found = JSON.stringify({ card, size });
        const at = `${theme}, ${name}`;
        check(
          `${at}: it is whole and in the window`,
          card.left >= 8 &&
            card.top >= 8 &&
            card.right <= size.width - 8 &&
            card.right - card.left === 290,
          found
        );
        check(
          `${at}: it ends where the row ends`,
          card.bottom === row.y + 38,
          found
        );
        check(
          `${at}: ${hasRoom ? 'the sidebar stays free' : 'it covers no more of the sidebar than it has to'}`,
          hasRoom ? card.left === sidebar + 8 : card.right === size.width - 8,
          found
        );
        if (pictures) {
          mkdirSync(pictures, { recursive: true });
          const image = await page.capturePage();
          const file = `${theme}-${name.replaceAll(' ', '-')}.png`;
          writeFileSync(join(pictures, file), image.toPNG());
        }
        menu.close();
        window.destroy();
      }
  } catch (error) {
    failed = true;
    say(`FAIL ${error?.stack ?? error}`);
  }
  clearTimeout(stop);
  say(failed ? 'RESULT RED' : 'RESULT GREEN');
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  app.exit(failed ? 1 : 0);
});
app.on('window-all-closed', () => {});
