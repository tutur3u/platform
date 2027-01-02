// Usage: electron test/settings-ready-window.mjs OUT, after `bun run build` and
// `bun run build:pages`, on a computer with a screen. Everything is made up,
// and the folder of the app is thrown away. It opens Settings in a real window,
// signed in and signed out, clicks through all pages and writes down every
// frame. A page has to be complete in its first frame, load nothing by the
// click and stand still after it. It writes a picture of each page into OUT.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BaseWindow, nativeTheme } from 'electron';
import { createOwnCalls } from '../dist/main/pages/own-calls.js';
import { createSettingsPages } from '../dist/main/pages/settings-pages.js';
import { registerOwnScheme } from '../dist/main/this-mac/view.js';
import { APP_CHOICES, choicesOf } from '../dist/shared/choices/calls.js';
import { CHOICES } from '../dist/shared/notices/calls.js';
import { ICON_IDS } from '../dist/shared/theme/icons.js';
import { firstLook } from '../dist/shared/theme/look.js';

const out = process.argv.at(-1);
const language = process.env.PICTURE_LANGUAGE === 'vi' ? 'vi' : 'en';
const mode = language === 'vi' ? 'dark' : 'light';
mkdirSync(out, { recursive: true });
const root = mkdtempSync(join(tmpdir(), 'settings-ready-'));
app.setPath('userData', join(root, 'app'));
// Other windows may lie over this one. It has to draw as often as in front.
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.enableSandbox();
registerOwnScheme();
app.on('window-all-closed', () => {});
const end = (code) => {
  rmSync(root, { recursive: true, force: true });
  app.exit(code);
};
setTimeout(() => {
  console.log('RESULT RED too slow');
  end(1);
}, 120_000).unref();

/** The account answers so late that no page can wait for it and seem ready. */
const ACCOUNT_MS = 700;
/** Whether the account is asked before a page that shows its answer is opened. */
const IS_AHEAD = true;
/** All that Settings may ask for by itself. None of it changes anything. */
const READS = new Set([
  ...['look.state', 'look.icons', 'settings.facts', 'appLock', 'labs.state'],
  ...['choices.state', 'choices.load', 'notices.state', 'notices.load'],
  'settings.profile',
  'settings.publicProfile',
  ...['settings.factors', 'settings.sessions'],
  ...['settings.plan', 'settings.credits'],
  'settings.chatDisplay',
  'memoryPreferences.learning',
  'memoryPreferences.use',
  'models.local',
  'val.keyState',
]);
/** A click may be seen in the frame after the next. */
const MOST_FRAMES = 3;

let red = 0;
const say = (isGood, text) => {
  if (!isGood) red += 1;
  console.log(`${isGood ? 'ok   ' : 'RED  '} ${text}`);
};
async function until(probe, ms) {
  const last = Date.now() + ms;
  while (Date.now() < last) {
    if (await probe()) return true;
    await sleep(50);
  }
  return false;
}

/** What this Mac and the account answer, and what was asked. */
const privateReads = ['projects', 'datasets', 'profile', 'data', 'history'].map(
  (name) => 'lumenSettings.' + name
);
const indicators = {
  appearance: '.settings-section button',
  'public-profile': '.settings-section',
  'account-security': '.settings-section button',
  plan: '.settings-section button',
  security: '.settings-section button, .settings-section a',
  shortcuts: 'input',
  notifications: '#notices-account',
  privacy: '[role=switch]',
  sync: '[role=switch]',
  storage: '#storage-chat',
  models: '#models-chat, [data-check-models]',
  'api-keys': '#models-keys',
  'chat-display': '[role=switch]',
  'lumen-memory': '.settings-row',
  projects: '#projects-demo',
  datasets: '#datasets-list',
  data: '#data-keeps',
  backups: '#data-backups',
  history: '#history-changes',
  profile: '#profile-me',
  labs: '[role=switch]',
  tasks: '#tasks-account',
  calendar: '#calendar-account',
  contacts: '#contacts-account',
  'whats-new': 'ol',
  'open-source': '#licences button',
  updates: '#updates',
  about: 'dl',
};
function aMac(signedIn, running = true) {
  const project = { id: 'example', name: 'Example' };
  const asked = [];
  let choices = null;
  let notices = null;
  const picture = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" rx="18" fill="teal"/></svg>')}`;
  const answers = {
    'settings.startEngine': () => true,
    'val.keyState': () => ({
      ...{ on: false, saved: false, round: 1, active: null },
      keys: [],
    }),
    'look.state': () => ({
      ...firstLook(),
      language,
      languageNow: language,
      mode,
      ...{
        icon: ICON_IDS[0],
        packedIcon: ICON_IDS[0],
        badge: true,
        appRows: 'all',
      },
    }),
    'look.icons': () => ICON_IDS.map((id) => ({ id, picture })),
    'settings.facts': () => ({
      ...{ name: 'Tuturuuu', version: '1.0.1', channel: 'canary', build: 4 },
      ...{ commit: 'a'.repeat(40), time: '2026-12-25T11:00:00Z' },
      ...{
        engine: '0.7.0',
        system: 'macOS',
        hasLumen: false,
        hasEngine: true,
        engineRunning: running,
        models: true,
        signedIn,
      },
      updates: {
        update: {
          ...{ is: 'none', current: '1.0.1', available: null },
          ...{ progress: null, failed: null, why: null, canRetry: false },
          ...{ checkedAt: Date.now(), auto: true, when: 'idle' },
          ...{ modes: ['idle', 'ask', 'quit'], enrollment: 'enrolled' },
        },
        channels: {
          current: 'canary',
          choices: ['stable', 'nightly', 'canary'],
          ready: [],
          canOpen: false,
          opening: null,
        },
      },
      isHere: !signedIn,
      apps: ['notes', 'chat', 'contacts', 'tools'],
    }),
    'lumenSettings.projects': () => ({
      value: {
        workspaces: [{ id: 'demo', name: 'Demo', projects: [project] }],
        opens: 'example',
        start: 'first',
        deleted: [],
      },
    }),
    'lumenSettings.datasets': () => ({ value: { project, datasets: [] } }),
    'lumenSettings.data': () => ({
      value: { project, backups: [], keeps: [] },
    }),
    'lumenSettings.history': () => ({
      value: { project, events: [], hasMore: false },
    }),
    'lumenSettings.profile': () => ({
      value: { project, me: { name: 'Local example' }, complete: 1 },
    }),
    'settings.profile': async () => {
      await sleep(ACCOUNT_MS);
      assert.ok(signedIn);
      return { name: 'Demo Person', email: 'demo@example.invalid' };
    },
    'settings.publicProfile': async () => {
      await sleep(ACCOUNT_MS);
      assert.ok(signedIn);
      return { name: 'Demo Person', handle: 'demo', bio: '', picture: '' };
    },
    'settings.factors': () => [],
    'settings.plan': () => ({
      current: null,
      offered: [
        { name: 'Free', isCurrent: true, isPerSeat: false, prices: [] },
      ],
    }),
    'settings.credits': () => ({ left: 40, total: 100, until: '' }),
    'settings.sessions': () => ({
      sessions: [
        ...[
          { kind: 'desktop-app', name: '', system: 'macOS', isCurrent: true },
          { kind: 'browser', name: 'Safari', system: 'iOS', isCurrent: false },
        ].map((one) => ({ ...one, lastAt: '2026-01-02T03:04:05.000Z' })),
      ],
      total: 2,
    }),
    'settings.chatDisplay': () => false,
    'memoryPreferences.learning': () => ({ value: { mode: 'off' } }),
    'memoryPreferences.use': () => ({ value: { recall: false } }),
    'models.local': () => ({
      value: {
        discoveryPending: true,
        isOff: false,
        models: [],
        more: [
          { provider: 'tuturuuu-ai', label: 'Tuturuuu AI Studio', need: 'key' },
        ],
        chat: null,
        jobs: { ask: null, suggest: null, connect: null },
        background: false,
        isPaused: true,
        keys: 'never',
        providers: [
          {
            provider: 'tuturuuu-ai',
            label: 'Tuturuuu AI Studio',
            active: null,
            refused: false,
            keys: [],
          },
        ],
      },
    }),
    appLock: () => ({ on: false, after: 5, hasTouchId: true }),
    'labs.state': () => ({ tabs: false, search: false, home: false }),
    'choices.state': () => ({ signedIn, known: choices }),
    'choices.load': async ({ app: one }) => {
      await sleep(ACCOUNT_MS);
      const found = choicesOf(one).map((name) => [name, APP_CHOICES[name][0]]);
      choices = { ...choices, ...Object.fromEntries(found) };
      return { known: choices, failed: [] };
    },
    'notices.state': () => ({ signedIn, known: notices }),
    'notices.load': async () => {
      await sleep(ACCOUNT_MS);
      notices = Object.fromEntries(CHOICES.map((choice) => [choice, true]));
      return notices;
    },
  };
  const names = [
    ...Object.keys(answers),
    ...['choices.set', 'notices.set', 'labs.set', 'changeAppLock', 'lockNow'],
    ...['look.mode', 'look.theme', 'look.textSize', 'look.icon', 'look.badge'],
    ...['look.appRows', 'look.save', 'look.remove', 'look.import'],
    ...['look.export', 'settings.close', 'settings.go', 'settings.check'],
    ...['settings.updateAuto', 'settings.updateWhen', 'settings.install'],
    ...['settings.channel', 'settings.export'],
    ...['settings.retry', 'settings.accept'],
  ];
  const run = async (name, given) => {
    asked.push({ name, isAhead: given?.ahead === true });
    const answer = answers[name];
    if (!answer) return { ok: false, why: 'failed' };
    return { ok: true, value: await answer(given ?? {}) };
  };
  return { asked, calls: createOwnCalls([{ names, run }], () => true) };
}

/** Runs in the page: clicks the line at `index`, and sees every frame after it. */
const CLICK = (index) => `(async () => {
  const frame = () => new Promise((done) => requestAnimationFrame(done));
  const line = document.querySelectorAll('.settings-shell-item')[${index}];
  const wanted = line.textContent.trim();
  const page = () => document.querySelector('[role=dialog] [data-page]');
  const look = () => {
    const one = page();
    const inSight = (it) => {
      const box = it.getBoundingClientRect();
      return box.width > 0 && box.top < innerHeight && box.bottom > 0;
    };
    const all = [...(one?.querySelectorAll('*') ?? [])];
    return {
      hasContent: Boolean(one && one.querySelector((${JSON.stringify(indicators)})[one.dataset.settingsId]) && !one.querySelector('[role=alert]')),
      title: one?.querySelector('h2')?.textContent ?? '',
      text: (one?.innerText ?? '').trim(),
      isWaiting: Boolean(document.querySelector('[data-waiting]')),
      isOff: all.filter((it) => it.matches(':disabled, [aria-busy=true]') && inSight(it)).length,
      boxes: all.filter(inSight).map((it) => {
        const { x, y, width, height } = it.getBoundingClientRect();
        return [it.localName, x, y, width, height].map((n) => Math.round(n) || n).join(' ');
      }).join('|'),
      pictures: all.filter((it) => it.localName === 'img' && inSight(it) && !it.complete).length,
    };
  };
  const files = () => performance.getEntriesByType('resource').map(({ name }) => name);
  const before = new Set(files());
  line.click();
  const begun = performance.now();
  let frames = 0;
  let first;
  do {
    await frame();
    frames += 1;
    first = look();
  } while (first.title !== wanted && performance.now() - begun < 5000);
  const took = Math.round(performance.now() - begun);
  const changes = [];
  while (performance.now() - begun < took + 1200) {
    await frame();
    const now = look();
    for (const name of ['text', 'boxes', 'isOff', 'isWaiting'])
      if (now[name] !== first[name] && !changes.includes(name)) changes.push(name);
  }
  return {
    ...{ wanted, frames, took, changes },
    first: { ...first, boxes: undefined },
    files: files().filter((name) => !before.has(name)),
  };
})()`;

async function goThrough(window, signedIn) {
  const who = signedIn ? 'signed in' : 'signed out';
  const { asked, calls } = aMac(signedIn);
  const settings = createSettingsPages({
    ...{ calls, openLink() {} },
    changed() {},
    opened() {},
  });
  const begun = Date.now();
  settings.open('/settings/about');
  assert.ok(await until(() => settings.view, 10_000), 'Settings opens');
  console.log(`      ${who}: Settings is there after ${Date.now() - begun} ms`);
  const { view } = settings;
  window.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: 1280, height: 860 });
  const run = (code) => view.webContents.executeJavaScript(code);
  const count = await run(
    `document.querySelectorAll('.settings-shell-item').length`
  );
  assert.equal(await run('document.documentElement.lang'), language);
  assert.equal(
    await run("document.documentElement.classList.contains('dark')"),
    mode === 'dark'
  );
  say(
    await run("document.querySelectorAll('[data-page]').length === 1"),
    who + ' has one active page'
  );
  say(count === 21, `${who}: the list has ${count} pages`);
  const isBuilt = await until(
    () =>
      run(
        `[...document.querySelectorAll('.settings-shell-page h2:first-child')].filter((it) => it.parentElement.textContent.length > it.textContent.length).length === ${count}`
      ),
    6_000
  );
  say(isBuilt, `${who}: every page is built before a click`);
  // Exercise the first switch as soon as all pages exist, without a grace sleep.
  for (const name of [
    'settings.chatDisplay',
    'memoryPreferences.learning',
    'memoryPreferences.use',
  ]) {
    say(
      asked.filter((item) => item.name === name).length === 1,
      who + ' prepared ' + name
    );
  }
  assert(
    !asked.some(({ name }) =>
      ['models.local', 'settings.startEngine', 'val.keyState'].includes(name)
    )
  );
  const early = asked.filter(
    ({ name, isAhead }) =>
      !READS.has(name) || (name.endsWith('.load') && !isAhead)
  );
  say(
    early.length === 0,
    `${who}: before a click nothing but reads is asked for${early.map(({ name }) => ` ${name}`).join('')}`
  );
  const loads = asked.filter(({ name }) => name.endsWith('.load')).length;
  say(
    loads === (signedIn && IS_AHEAD ? 4 : 0),
    `${who}: the account was asked ${loads} times`
  );
  // From the last to the first. None of them is open when it is clicked.
  for (let index = count - 1; index >= 0; index -= 1) {
    const from = asked.length;
    const it = await run(CLICK(index));
    // Then only the values may still come, each in its place.
    const isLate =
      !IS_AHEAD && asked.slice(from).some(({ name }) => name.endsWith('.load'));
    const later = it.changes.filter((what) => !isLate || what === 'boxes');
    const local = await run(
      "['models','api-keys','skills','lumen-memory','profile','projects','datasets','history','data','backups'].includes(location.hash.split('/').at(-1))"
    );
    const changing = asked
      .slice(from)
      .filter(
        ({ name }) =>
          !READS.has(name) &&
          !privateReads.includes(name) &&
          !(local && name === 'settings.startEngine')
      );
    const faults = [
      !it.first.hasContent && 'missing page-specific content',
      it.first.title !== it.wanted && 'never opens',
      it.frames > MOST_FRAMES && `needs ${it.frames} frames`,
      it.first.text.length <= it.wanted.length && 'is empty at first',
      it.first.isWaiting && !isLate && 'waits',
      it.first.pictures > 0 && `lacks ${it.first.pictures} pictures`,
      it.files.some((name) => name.endsWith('.js')) && 'loads its code now',
      later.length > 0 && `changes its ${later.join(' and ')}`,
      ...changing.map(({ name }) => `asks for ${name}`),
    ].filter(Boolean);
    say(
      faults.length === 0,
      `${who}: ${it.wanted}, ${it.frames} frames, ${it.took} ms${faults.length ? `: ${faults.join('; ')}` : ''}`
    );
    if (
      await run(
        "!!document.querySelector('[data-page][data-settings-id=account-security]')"
      )
    ) {
      const hasEmail = () =>
        run(
          "document.querySelector('[data-page]').textContent.includes('demo@example.invalid')"
        );
      if (signedIn)
        assert.ok(await until(hasEmail, 2000), 'delayed profile renders');
      else assert.equal(await hasEmail(), false);
    }
    const image = await view.webContents.capturePage();
    const name = `${who} ${String(index + 1).padStart(2, '0')} ${it.wanted}`;
    const file = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    assert(!image.isEmpty());
    writeFileSync(join(out, `${file}.png`), image.toPNG());
    const resize = async (width) => {
      view.setBounds({ x: 0, y: 0, width, height: 860 });
      assert.ok(await until(() => run('innerWidth === ' + width), 2000));
      await run(
        'new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))'
      );
    };
    await resize(390);
    say(
      await run(`(() => {
      const page = document.querySelector('[data-page]');
      return page.getBoundingClientRect().width > 0 && page.scrollWidth <= page.clientWidth + 1;
    })()`),
      who + ' narrow ' + it.wanted
    );
    const small = await view.webContents.capturePage();
    assert(!small.isEmpty());
    writeFileSync(join(out, file + '-narrow.png'), small.toPNG());
    if (
      await run(
        "!!document.querySelector('[data-page][data-settings-id=models]')"
      )
    ) {
      assert.ok(
        await run("!!document.querySelector('[data-page] #models-keys')")
      );
      assert.ok(asked.some(({ name }) => name === 'models.local'));
      assert.ok(!asked.some(({ name }) => name === 'models.state'));
      const target =
        '[data-page] #models-keys button[aria-disabled=true][aria-description]';
      assert.ok(
        await run(`(() => {
        const button = document.querySelector('${target}');
        if (!button || button.disabled || button.tabIndex < 0) return false;
        button.scrollIntoView({ block: 'center' });
        return true;
      })()`)
      );
      view.webContents.focus();
      for (let step = 0; step < 30; step++) {
        for (const type of ['keyDown', 'keyUp'])
          view.webContents.sendInputEvent({ type, keyCode: 'Tab' });
        if (
          await run(
            `new Promise(done => requestAnimationFrame(() => done(document.activeElement.matches('${target}'))))`
          )
        )
          break;
      }
      assert.ok(
        await until(
          () =>
            run(`(() => {
        const hint = document.querySelector('[data-title-hint]:not([hidden])');
        return document.activeElement.matches('${target}') && hint?.textContent === document.activeElement.getAttribute('aria-description');
      })()`),
          2500
        ),
        'AI reason visible on keyboard focus'
      );
      writeFileSync(
        join(out, file + '-tooltip.png'),
        (await view.webContents.capturePage()).toPNG()
      );
    }
    await resize(1280);
  }
  window.contentView.removeChildView(view);
  settings.close();
}

async function stopped(window, part) {
  const { asked, calls } = aMac(false, false);
  const settings = createSettingsPages({
    calls,
    openLink() {},
    changed() {},
    opened() {},
  });
  settings.open('/settings/' + part);
  assert.ok(await until(() => settings.view, 10000));
  const { view } = settings;
  window.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: 1280, height: 860 });
  const run = (code) => view.webContents.executeJavaScript(code);
  assert.ok(
    await until(
      () =>
        run("document.querySelectorAll('[data-settings-id]').length === 21"),
      6000
    ),
    'all stopped Settings pages mounted'
  );
  const read =
    part === 'skills'
      ? 'skills.list'
      : part === 'models' || part === 'api-keys'
        ? 'models.local'
        : part === 'lumen-memory'
          ? 'memoryPreferences.learning'
          : 'lumenSettings.' + (part === 'backups' ? 'data' : part);
  assert.ok(
    await until(() => asked.some(({ name }) => name === read), 2500),
    part
  );
  const starts = asked.filter(({ name }) => name === 'settings.startEngine');
  assert.equal(starts.length, 1, part);
  assert.ok(
    asked.indexOf(starts[0]) < asked.findIndex(({ name }) => name === read)
  );
  assert.ok(!asked.some(({ name }) => name === 'models.state'));
  assert.ok(
    !asked.some(({ name }) => privateReads.includes(name) && name !== read)
  );
  assert.ok(
    await until(
      () =>
        run(
          "!!document.querySelector('[data-page] " +
            indicators[part] +
            "') && !document.querySelector('[data-page] [role=alert]')"
        ),
      2500
    ),
    part
  );
  writeFileSync(
    join(out, 'stopped-' + part + '.png'),
    (await view.webContents.capturePage()).toPNG()
  );
  window.contentView.removeChildView(view);
  settings.close();
}

// Electron is ready only after this file has loaded, so nothing here waits for it.
app
  .whenReady()
  .then(async () => {
    nativeTheme.themeSource = mode;
    const window = new BaseWindow({ width: 1280, height: 860, show: true });
    window.setContentSize(1280, 860);
    for (const signedIn of [true, false]) await goThrough(window, signedIn);
    for (const part of [
      'models',
      'api-keys',
      'skills',
      'projects',
      'datasets',
      'history',
      'profile',
      'data',
      'backups',
      'lumen-memory',
    ])
      await stopped(window, part);
    window.destroy();
    console.log(red ? `RESULT RED ${red}` : 'RESULT GREEN');
    end(red ? 1 : 0);
  })
  .catch((error) => {
    console.log(`RED   ${error.stack}`);
    console.log('RESULT RED');
    end(1);
  });
