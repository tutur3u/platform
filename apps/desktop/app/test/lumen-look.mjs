// Usage: electron test/lumen-look.mjs, after `bun run build`, on a computer with
// a screen. LUMEN_ENGINE names the real engine, with guardian.cjs beside it.
// PICTURES names a folder. Everything in here is made up and thrown away.
//
// Lumen starts with another look, chosen before. Its page must then show the
// design of Tuturuuu, follow light and dark at once, and keep all the rest.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BaseWindow, nativeTheme } from 'electron';
import { startEngine } from '../dist/main/lumen/engine.js';
import { LOOK } from '../dist/main/lumen/look.js';
import { createLumen } from '../dist/main/lumen/lumen.js';

const engine = process.env.LUMEN_ENGINE ?? '';
const pictures = process.env.PICTURES;
const root = mkdtempSync(join(tmpdir(), 'lumen-look-'));
app.setPath('userData', join(root, 'app'));
app.on('window-all-closed', () => {});
const say = (text) => process.stdout.write(`${text}\n`);
async function until(probe, what, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await probe()) return;
    await sleep(100);
  }
  assert.fail(`never: ${what}`);
}

const BEFORE = {
  'lumen.design': 'classic',
  'lumen.classicPalette': 'growth',
  'lumen.look': 'tuturuuu',
  'lumen.theme': 'light',
  'lumen.textSize': '110',
  'lumen.language': 'vi',
};
const NAMES = ['Gạo tẻ Điện Biên', 'Nước mắm Phú Quốc', 'Chè Thái Nguyên'];

const asking =
  ({ origin, secret }) =>
  async (method, path, body) => {
    const answer = await fetch(`${origin}/api/${path}`, {
      method,
      headers: { 'x-lumen-token': secret, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    assert.ok(answer.ok, `${method} ${path}: ${answer.status}`);
    return answer.json();
  };

/** As a person left it who used an earlier version of the app. */
async function anEarlierLumen(folder) {
  const first = await startEngine({ folder, program: engine, keychain: false });
  const call = asking(await first.ready);
  await call('PATCH', 'preferences', BEFORE);
  const { id } = await call('POST', 'collections', {
    name: 'Kho hàng',
    fields: [{ key: 'title', label: 'Tên', type: 'text' }],
  });
  for (const title of NAMES)
    await call('POST', `collections/${id}/records`, { data: { title } });
  await first.stop();
}

/** Words whose colour is too close to what lies behind them. */
const HARD_TO_READ = `(() => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  const flat = (colours) => {
    pen.clearRect(0, 0, 1, 1);
    for (const colour of colours) { pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); }
    return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const light = (rgb) => {
    const [r, g, b] = rgb.map((part) => (part /= 255) <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const wrong = [];
  let looked = 0;
  for (const one of document.querySelectorAll('body *')) {
    const words = [...one.childNodes].filter((node) => node.nodeType === 3).map((node) => node.data.trim()).join('');
    if (!words || !one.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    if (one.closest('[aria-hidden=true], :disabled, [aria-disabled=true], .sr-only, svg')) continue;
    const behind = [];
    let image = false;
    for (let at = one; at; at = at.parentElement) {
      const style = getComputedStyle(at);
      behind.unshift(style.backgroundColor);
      image ||= style.backgroundImage !== 'none';
    }
    if (image) continue;
    looked += 1;
    const ground = flat(['Canvas', ...behind]);
    const word = flat(['rgb(' + ground + ')', getComputedStyle(one).color]);
    const [high, low] = [light(word), light(ground)].sort((a, b) => b - a);
    const ratio = (high + 0.05) / (low + 0.05);
    if (ratio < 4.5) wrong.push(words.slice(0, 40) + ' ' + ratio.toFixed(2));
  }
  return { looked, wrong };
})()`;

async function looksNative(window) {
  const folder = join(root, 'Lumen');
  await anEarlierLumen(folder);
  const lumen = createLumen({
    folder,
    engine,
    language: 'vi',
    keychain: false,
    refused: async () => null,
    ask: async () => 1,
    askNow: () => 1,
    openLink() {},
    changed() {},
  });
  const problems = [];
  try {
    nativeTheme.themeSource = 'dark';
    const opening = lumen.open();
    await until(() => lumen.view, 'a view');
    const { webContents: contents } = lumen.view;
    contents.on('console-message', ({ message }) => {
      if (/content security policy/i.test(message)) problems.push(message);
    });
    window.contentView.addChildView(lumen.view);
    const size = (width, height) =>
      lumen.view.setBounds({ x: 0, y: 0, width, height });
    size(1200, 800);
    await opening;
    assert.equal(lumen.state, 'open', `${lumen.error}`);
    const ask = (code) => contents.executeJavaScript(code, true);
    const picture = async (name) => {
      if (!pictures) return;
      const image = await contents.capturePage();
      writeFileSync(join(pictures, `${name}.png`), image.toPNG());
    };
    await until(
      () => ask('document.querySelector("nav.sidebar")?.innerText.length > 10'),
      'the sidebar'
    );

    const home = join(folder, 'data');
    const { port } = JSON.parse(readFileSync(join(home, 'lumen.pid'), 'utf8'));
    const call = asking({
      origin: `http://127.0.0.1:${port}`,
      secret: readFileSync(join(home, 'session-token'), 'utf8').trim(),
    });
    const settings = await call('GET', 'preferences');
    for (const [name, value] of Object.entries({ ...BEFORE, ...LOOK }))
      assert.equal(settings[name], value, name);
    say('PASS only the look changed; text size and language stay');

    const seen = () =>
      ask(`(() => {
        const root = document.documentElement, body = getComputedStyle(document.body);
        const mark = document.querySelector('nav.sidebar [data-sidebar-header] [data-side=mark]');
        return {
          design: root.dataset.ui,
          dark: root.classList.contains('dark'),
          ground: getComputedStyle(root).getPropertyValue('--background').trim(),
          scrim: getComputedStyle(root).getPropertyValue('--sorbet-scrim').trim(),
          font: body.fontFamily,
          mark: mark && getComputedStyle(mark).visibility,
        };
      })()`);
    const isNative = async (dark) => {
      const now = await seen();
      assert.equal(now.design, 'sorbet');
      assert.equal(now.dark, dark);
      assert.equal(now.ground, dark ? '#18151c' : '#fffbfa');
      // Only the style of the app has this one; Lumen's own copy is older.
      assert.match(now.scrim, dark ? /0\.6\)/ : /0\.32\)/);
      assert.match(now.font, /^"?Nunito/);
      assert.equal(now.mark, 'hidden');
    };
    await isNative(true);
    assert.ok(
      await ask(
        `document.fonts.load('500 14px "Nunito Variable"', 'Điện ệ ữ ợ').then((fonts) => fonts.length > 0)`
      ),
      'Nunito for Vietnamese'
    );
    say('PASS colours, font and sidebar are those of Tuturuuu');

    const PAGES = {
      home: '#/home',
      explorer: '#/explorer',
      graph: '#/graph',
      chat: '#/chat',
      settings: '#/home?settingsTab=appearance',
    };
    const hard = [];
    for (const mode of ['dark', 'light']) {
      await ask('window.stayed = true');
      nativeTheme.themeSource = mode;
      await until(
        async () => (await seen()).dark === (mode === 'dark'),
        mode,
        2_000
      );
      await isNative(mode === 'dark');
      assert.equal(await ask('window.stayed'), true, 'the page started again');
      for (const [name, hash] of Object.entries(PAGES)) {
        await ask(`location.hash = ${JSON.stringify(hash)}; 0`);
        await sleep(1_500);
        const { looked, wrong } = await ask(HARD_TO_READ);
        assert.ok(looked > 5, `${name} shows only ${looked} words`);
        for (const one of wrong) hard.push(`${mode} ${name}: ${one}`);
        await picture(`${name}-${mode}`);
      }
      await ask("location.hash = '#/home'; 0");
      await sleep(500);
      contents.focus();
      for (const type of ['keyDown', 'keyUp', 'keyDown', 'keyUp'])
        contents.sendInputEvent({ type, keyCode: 'Tab' });
      await sleep(300);
      await picture(`focus-${mode}`);
      size(520, 600);
      await sleep(700);
      assert.ok(
        await ask('document.documentElement.scrollWidth <= innerWidth'),
        'a small window scrolls sideways'
      );
      assert.deepEqual(
        await ask(`(() => {
          const header = document.querySelector('[data-shell-page] > header');
          const signs = [...header.children].filter((one) => /^(?:svg|img)$/i.test(one.tagName));
          return [header.checkVisibility(), signs.length, signs.some((one) => one.checkVisibility()), /Lumen/.test(header.innerText)];
        })()`),
        [true, 1, false, true],
        'a small window shows the name without the sign'
      );
      await picture(`small-${mode}`);
      size(1200, 800);
      await sleep(500);
    }
    say('PASS light and dark follow at once, without a new start');

    await ask("location.hash = '#/home?settingsTab=appearance'; 0");
    await until(
      () => ask('Boolean(document.querySelector(".look-display"))'),
      'the appearance'
    );
    const choices = await ask(`(() => {
      const isShown = (one) => Boolean(one?.checkVisibility());
      const [theme, size] = document.querySelector('.look-display').children;
      return [isShown(document.querySelector('.look-grid')), isShown(theme), isShown(size)];
    })()`);
    assert.deepEqual(choices, [false, false, true]);
    say('PASS nobody chooses another look here, but the text size stays');

    contents.debugger.attach();
    await contents.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    await sleep(500);
    assert.equal(
      await ask(
        `document.getAnimations().filter((one) => one.playState === 'running' && one.effect.getTiming().iterations === Infinity).length`
      ),
      0
    );
    contents.debugger.detach();
    say('PASS nothing keeps moving with "Reduce motion"');

    const { collections = [] } = await call('GET', 'collections').then(
      (said) => (Array.isArray(said) ? { collections: said } : said)
    );
    const mine = collections.find(({ name }) => name === 'Kho hàng');
    assert.ok(mine, 'the collection is gone');
    const said = JSON.stringify(
      await call('GET', `collections/${mine.id}/records`)
    );
    for (const name of NAMES) assert.ok(said.includes(name), name);
    say('PASS every record is still there');

    assert.deepEqual(problems, []);
    say("PASS the page's own rules stopped nothing");
    assert.deepEqual(hard, [], 'words that are hard to read');
    say('PASS all words can be read');
  } finally {
    await lumen.close();
  }
}

async function all() {
  const window = new BaseWindow({ width: 1200, height: 800, show: false });
  window.showInactive();
  let failed = false;
  try {
    await looksNative(window);
  } catch (error) {
    failed = true;
    say(`FAIL ${error?.stack ?? error}`);
  }
  window.destroy();
  say(failed ? 'RED' : 'ALL PASSED');
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  app.exit(failed ? 1 : 0);
}

say('waiting for Electron');
app.whenReady().then(all);
