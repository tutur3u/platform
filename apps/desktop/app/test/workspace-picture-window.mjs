// Usage: electron test/workspace-picture-window.mjs light|dark en|vi <folder for
// pictures>, after `bun run build`, on a computer with a screen. It opens the
// sidebar's own page with its real script, in a folder that is thrown away. All
// names and pictures in it are made up.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BaseWindow, nativeTheme } from 'electron';

const [theme, language, pictures] = process.argv.slice(-3);
mkdirSync(pictures, { recursive: true });
const root = mkdtempSync(join(tmpdir(), 'workspace-picture-'));
app.setPath('userData', root);
app.commandLine.appendSwitch('user-data-dir', root);
app.commandLine.appendSwitch('use-mock-keychain');
app.commandLine.appendSwitch('lang', language);
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.enableSandbox();

const say = (text) => process.stdout.write(`${text}\n`);
const stop = setTimeout(() => {
  say('RESULT RED too slow');
  app.exit(1);
}, 60_000);

/** A wide picture: red, then green over the middle, then blue. */
const MAKE = `(async () => {
  const canvas = new OffscreenCanvas(900, 300);
  const pen = canvas.getContext('2d');
  ['#d02020', '#20a040', '#2040d0'].forEach((colour, at) => {
    pen.fillStyle = colour;
    pen.fillRect(at * 300, 0, 300, 300);
  });
  pen.fillStyle = '#ffd040';
  pen.fillRect(300, 0, 150, 150);
  const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 1 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return 'data:image/webp;base64,' + btoa(String.fromCharCode(...bytes));
})()`;

async function run() {
  const load = (name) => import(`../dist/main/${name}.js`);
  const [{ createBarView }, { stringsFor }] = await Promise.all(
    ['bar-view', 'strings'].map(load)
  );
  nativeTheme.themeSource = theme;
  const window = new BaseWindow({ width: 256, height: 480, show: false });
  const text = stringsFor(language);
  const bar = createBarView({
    ...{ text, locale: language, hasLumen: true, hasPages: true },
    pins: () => undefined,
    rows: () => 3,
    hasSearch: () => true,
    ...{ open() {}, press() {}, profile() {}, hover() {} },
  });
  const page = bar.view.webContents;
  const done = new Promise((resolve) => page.once('did-finish-load', resolve));
  window.contentView.addChildView(bar.view);
  await done;
  window.showInactive();
  bar.setProfile({ name: 'Test Person', unread: 0, picture: '' });
  const ask = (code) => page.executeJavaScript(code);
  const own = await bar.small(await ask(MAKE));
  assert.ok(own, 'the page makes the picture small');
  assert.equal(
    await bar.small('data:image/png;base64,AAAA').catch(() => null),
    null
  );

  page.debugger.attach('1.3');
  await page.debugger.sendCommand('Accessibility.enable');
  /** What a screen reader says of the button, and of all in it. */
  const heard = async () => {
    const { nodes } = await page.debugger.sendCommand(
      'Accessibility.getFullAXTree'
    );
    const buttons = nodes.filter(
      ({ role, properties = [] }) =>
        role?.value === 'button' &&
        properties.some(
          ({ name, value }) => name === 'hasPopup' && value.value === 'menu'
        )
    );
    return buttons.map(({ name }) => name.value);
  };
  const usual = {
    ...{ active: 'platform', signedIn: true, saves: null, leaving: false },
  };
  const team = language === 'vi' ? 'Đội làm vườn' : 'Garden Team';
  const club = language === 'vi' ? 'Câu lạc bộ sách' : 'Book Club';
  const cases = {
    picture: { here: false, library: team, picture: own },
    logo: { here: false, library: club, picture: '' },
    mac: { here: true, library: team, picture: own },
  };
  for (const [name, state] of Object.entries(cases))
    for (const folded of [false, true]) {
      const width = folded ? 72 : 256;
      bar.setFolded(folded);
      bar.view.setBounds({ x: 0, y: 0, width, height: 480 });
      bar.update({ ...usual, ...state });
      await sleep(250);
      const shown = await ask(`(() => {
        const library = document.querySelector('.library');
        const seen = [...library.querySelectorAll('img, svg:not(.more)')]
          .filter((one) => one.checkVisibility());
        const image = library.querySelector('img');
        const box = seen[0].getBoundingClientRect();
        return {
          kinds: seen.map((one) => one.localName),
          size: [box.width, box.height],
          natural: [image.naturalWidth, image.naturalHeight],
          extra: getComputedStyle(library, '::after').content,
        };
      })()`);
      const label = `${theme} ${language} ${name} ${folded ? 'narrow' : 'wide'}`;
      assert.deepEqual(shown.kinds, [state.here ? 'svg' : 'img'], label);
      assert.deepEqual(shown.size, [20, 20], label);
      assert.deepEqual(shown.natural, [60, 60], label);
      assert.equal(shown.extra, 'none', label);
      const words = state.here ? text.mac : state.library;
      assert.ok((await heard()).includes(words), `${label}: is read out`);
      writeFileSync(
        join(pictures, `${label.replaceAll(' ', '-')}.png`),
        (await page.capturePage()).toPNG()
      );
      say(`ok    ${label}`);
    }

  // The middle of the picture, with its colours, and a corner that is round.
  bar.update({ ...usual, ...cases.picture });
  await sleep(150);
  const points = await ask(`(() => {
    const pen = new OffscreenCanvas(60, 60).getContext('2d');
    pen.drawImage(document.querySelector('.library img'), 0, 0);
    return [[15, 15], [45, 45], [0, 0]].map((at) => [...pen.getImageData(...at, 1, 1).data]);
  })()`);
  const near = (point, colour) =>
    point.every((part, at) => Math.abs(part - colour[at]) <= 12);
  assert.ok(near(points[0], [255, 208, 64, 255]), `yellow: ${points[0]}`);
  assert.ok(near(points[1], [32, 160, 64, 255]), `green: ${points[1]}`);
  assert.ok(points[2][3] < 60, `the corner: ${points[2]}`);
  say(`ok    ${theme} ${language} colours`);
  bar.close();
  window.destroy();
}

app.on('window-all-closed', () => {});
app
  .whenReady()
  .then(run)
  .then(
    () => 0,
    (error) => {
      say(`RESULT RED ${error?.stack ?? error}`);
      return 1;
    }
  )
  .then((code) => {
    clearTimeout(stop);
    if (code === 0) say('RESULT GREEN');
    rmSync(root, { recursive: true, force: true });
    app.exit(code);
  });
