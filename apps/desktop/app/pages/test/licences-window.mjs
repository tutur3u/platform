// From the built app directory, run electron pages/test/licences-window.mjs OUT.
// Only --visible enables native keystrokes and screenshots on a cleared screen.
// Only the app's own local files are used. The profile and clipboard are test doubles.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BaseWindow, nativeTheme } from 'electron';
import { createOwnCalls } from '../../dist/main/pages/own-calls.js';
import { createSettingsPages } from '../../dist/main/pages/settings-pages.js';
import { registerOwnScheme } from '../../dist/main/this-mac/view.js';

const [, , out, modeFlag] = process.argv;
assert(modeFlag === undefined || modeFlag === '--visible');
const visible = modeFlag === '--visible';
assert(out, 'Pass an empty private output directory');
const asset = readFileSync(
  new URL('../../dist/pages/assets/licences.js', import.meta.url),
  'utf8'
);
const original = JSON.parse(/^export default (".*");\n$/s.exec(asset)[1]);
const rule = '='.repeat(78);
// Count the generated header lines independently of the UI's index. A
// single horizontal rule in a third-party document is part of its body.
const blocks = [...original.matchAll(/^={78}\n((?:[^\n]+\n)+?)={78}\n\n/gm)];
const heading =
  'Lumen’s engine, which answers in the app. What follows is its own list.';
const titles = blocks.flatMap(([prefix, names], index) => {
  const body = original.slice(
    blocks[index].index + prefix.length,
    blocks[index + 1]?.index
  );
  if (names.trim() === heading || !body.trim()) return [];
  return names.trimEnd().split('\n');
});
assert(titles.length > 1 && original.includes('LICENSES.chromium.html'));
assert(!titles.includes(heading));
const root = mkdtempSync(join(tmpdir(), 'licences-window-'));
app.setPath('userData', root);
if (!visible) app.dock?.hide();
app.enableSandbox();
registerOwnScheme();
app.on('window-all-closed', () => {});
app.once('quit', () => rmSync(root, { recursive: true, force: true }));
const stop = setTimeout(() => {
  console.error('RED window timeout');
  app.exit(1);
}, 60_000);

async function until(probe, label) {
  const end = Date.now() + 8_000;
  while (Date.now() < end) {
    if (await probe()) return;
    await sleep(50);
  }
  assert.fail(label);
}

async function check(language, mode, width) {
  const narrow = width < 768;
  nativeTheme.themeSource = mode;
  const values = {
    'settings.facts': {
      name: 'Tuturuuu',
      version: '1.0.0',
      channel: 'dev',
      build: null,
      commit: null,
      time: null,
      engine: null,
      system: null,
      updates: { update: null, channels: { current: 'dev', choices: ['stable', 'nightly', 'dev'], ready: [], canOpen: false, opening: null } },
      apps: [],
      hasLumen: false,
      hasEngine: false,
      signedIn: false,
      isHere: true,
    },
    'look.state': {
      language,
      languageNow: language,
      mode,
      theme: 'sorbet',
      calm: true,
      icon: null,
      packedIcon: 'night-sky',
      badge: null,
      textSize: null,
      own: [],
      edit: null,
      appRows: 2,
    },
    'look.icons': [],
    appLock: { on: false, after: 5, hasTouchId: false },
    'settings.close': null,
  };
  let closed = false;
  const calls = createOwnCalls(
    [
      {
        names: Object.keys(values),
        run(name) {
          if (name === 'settings.close') closed = true;
          return { ok: true, value: values[name] };
        },
      },
    ],
    () => true
  );
  const window = new BaseWindow({ width, height: 760, show: visible });
  window.setContentSize(width, 720);
  const settings = createSettingsPages({
    calls,
    changed() {},
    opened() {},
    openLink() {
      assert.fail('Unexpected link');
    },
  });
  try {
    settings.open('/settings/about/licences');
    await until(() => settings.view, 'Settings');
    window.contentView.addChildView(settings.view);
    settings.view.setBounds({ x: 0, y: 0, width, height: 720 });
    const view = settings.view.webContents;
    assert.equal(window.isVisible(), visible);
    if (!visible) view.setBackgroundThrottling(false);
    assert(!view.session.isPersistent());
    const run = (js) => view.executeJavaScript(js);
    const wait = (js) => until(() => run(js), js);
    const key = async (keyCode) => {
      if (!visible) {
        // A hidden window cannot receive OS input. Exercise the real handlers
        // and explicitly activate buttons since synthetic Enter has no default.
        const name = keyCode === 'Down' ? 'ArrowDown' : keyCode;
        await run(`(() => {
          const target = document.activeElement;
          const key = ${JSON.stringify(name)};
          const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
          if (target.dispatchEvent(event) && key === 'Enter' && target.matches('button'))
            target.click();
          document.activeElement.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
        })()`);
        return;
      }
      view.focus();
      for (const type of ['keyDown', 'keyUp'])
        view.sendInputEvent({ type, keyCode });
    };
    const picture = async (name) => {
      await sleep(300);
      assert(
        await run(`[...document.querySelectorAll(
        '.licence-dialog,.licence-results,.licence-document,.licence-toolbar'
      )].every(el => el.scrollWidth <= el.clientWidth + 1)`),
        'horizontal overflow'
      );
      if (!visible) {
        assert(!window.isVisible());
        return;
      }
      const image = await view.capturePage();
      assert(!image.isEmpty());
      writeFileSync(
        join(out, [language, mode, width, name].join('-') + '.png'),
        image.toPNG()
      );
    };
    const resize = async (to, zoom = 1) => {
      window.setContentSize(to, 720);
      settings.view.setBounds({ x: 0, y: 0, width: to, height: 720 });
      view.setZoomFactor(zoom);
      await wait(`Math.abs(innerWidth - ${to / zoom}) <= 1`);
      await wait(
        `findOne('.licence-browser').hasAttribute('data-narrow') === ${to / zoom < 768}`
      );
    };
    const focused = (selector) =>
      wait(`document.activeElement.matches(${JSON.stringify(selector)}) &&
        document.activeElement.getClientRects().length > 0`);
    await run(`(() => {
      window.findOne = selector => document.querySelector(selector);
      window.search = value => {
        const input = findOne('.licence-sidebar input');
        input.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async text => { window.copied = text; } }
      });
    })()`);
    await wait("!!findOne('[data-page] #licences button')");
    await run("findOne('[data-page] #licences button').click()");
    await wait("document.activeElement.matches('.licence-sidebar input')");
    assert.equal(
      await run("document.documentElement.classList.contains('dark')"),
      mode === 'dark'
    );
    assert.equal(
      await run("findOne('.licence-full').textContent.trim()"),
      language === 'vi' ? 'Toàn văn' : 'Full text'
    );
    const count = await run(
      "document.querySelectorAll('.licence-option').length"
    );
    assert.equal(
      count,
      titles.length + 1,
      'real notice headers plus the file reference'
    );
    await picture('list');
    if (original.includes(heading)) {
      await run("search('which answers in the app')");
      await wait("!!findOne('.licence-sidebar [role=status]')");
      assert(
        !(await run(
          "!!findOne('.licence-option, .licence-copy, .licence-reader')"
        ))
      );
      await run("search('Lumen')");
      await wait("!!findOne('.licence-option')");
      await key('Enter');
      await focused('.licence-document');
      assert(
        await run("!!findOne('.licence-document pre').textContent.trim()")
      );
      await run("findOne('.licence-copy').click()");
      await wait('!!window.copied');
      const engine = await run('window.copied');
      assert(!engine.includes(heading) && original.includes(engine));
      await run("window.copied = ''");
      if (narrow) {
        await key('Escape');
        await focused('.licence-option');
      }
    }
    await run("search('zzzzz-no-such-notice')");
    await wait("!!findOne('.licence-sidebar [role=status]')");
    assert(
      !(await run(
        "!!findOne('.licence-option, .licence-copy, .licence-reader')"
      ))
    );
    await run("findOne('.licence-sidebar [role=status] + button').click()");
    await wait("findOne('.licence-sidebar input').value === ''");
    await key('Down');
    await wait("document.activeElement.matches('.licence-option')");
    await key('End');
    await wait(
      "document.activeElement === [...document.querySelectorAll('.licence-option')].at(-1)"
    );
    await key('Home');
    await wait("document.activeElement === findOne('.licence-option')");
    await key('Enter');
    await wait("document.activeElement.matches('.licence-document')");
    await picture('reader');
    await run("findOne('.licence-copy').click()");
    await wait('!!window.copied');
    const selected = await run('window.copied');
    assert(selected.startsWith(rule) && original.includes(selected));
    const body = await run("findOne('.licence-document pre').textContent");
    assert(body.trim() && selected.endsWith(body));
    if (!narrow) {
      // Both panes are visible. Moving focus without selecting a new item
      // must still choose the right pane when shrinking the window.
      await run("findOne('.licence-sidebar input').focus()");
      await resize(390);
      await focused('.licence-sidebar input');
      await resize(width);
      await focused('.licence-sidebar input');
      await run("findOne('.licence-copy').focus()");
      await resize(width, 2);
      await focused('.licence-copy');
      await picture('zoom');
      await run("findOne('.licence-back').focus()");
      await focused('.licence-back');
      await resize(width);
      await focused('.licence-document');
      await resize(390);
      await focused('.licence-document');
    }
    await key('Escape');
    await focused('.licence-option[aria-selected=true]');
    assert(!closed);
    if (!narrow) {
      await resize(width);
      await focused('.licence-option[aria-selected=true]');
    }
    await run("search('LICENSES.chromium.html')");
    await wait("document.querySelectorAll('.licence-option').length === 1");
    await key('Enter');
    await wait(
      "findOne('.licence-document pre')?.textContent.includes('LICENSE.electron.txt')"
    );
    if (narrow) {
      await run("findOne('.licence-back').click()");
      await wait("document.activeElement.matches('.licence-option')");
      assert.equal(
        await run("findOne('.licence-sidebar input').value"),
        'LICENSES.chromium.html'
      );
    }
    await run("findOne('.licence-full').click()");
    await wait(
      "findOne('.licence-full').getAttribute('aria-pressed') === 'true'"
    );
    assert(
      (await run("findOne('.licence-document pre').textContent")) === original
    );
    await run("window.copied = ''; findOne('.licence-copy').click()");
    await wait('!!window.copied');
    assert((await run('window.copied')) === original, 'exact full text copy');
    if (narrow) {
      await key('Escape');
      await wait("document.activeElement.matches('.licence-full')");
    }
    await key('Escape');
    await wait("!findOne('.licence-dialog')");
    assert(!closed, 'Settings stays open');
    await run("findOne('[data-page] #licences button').click()");
    await wait("findOne('.licence-sidebar input')?.value === ''");
    console.log(
      'ok',
      visible ? 'visible' : 'hidden DOM',
      language,
      mode,
      width,
      titles.length,
      'notice headers plus reference, exact text and navigation'
    );
  } finally {
    settings.close();
    window.destroy();
  }
}

app
  .whenReady()
  .then(async () => {
    await check('en', 'light', 1160);
    await check('vi', 'dark', 390);
    clearTimeout(stop);
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
