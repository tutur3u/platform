import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { MenuItemConstructorOptions } from 'electron';
import { ChoiceFile } from '../src/main/updates/choice-file.ts';
import { createUpdateControl } from '../src/main/updates/control.ts';
import { updateItems } from '../src/main/updates/menu.ts';
import { createPublicUpdates } from '../src/main/updates/public.ts';
import type { UpdateNow } from '../src/shared/settings.ts';
import type {
  Channel,
  PrivateChannel,
  UpdateChoice,
  UpdateNews,
} from '../src/shared/updates.ts';
import { updatesEn, updatesVi } from '../src/shared/updates-text.ts';
import { temporary } from './this-mac-help.ts';

const NEWS: UpdateNews = {
  is: 'none',
  current: '52',
  available: null,
  progress: null,
  failed: null,
  why: null,
  canRetry: false,
  checkedAt: null,
  auto: false,
  when: 'idle',
  modes: ['idle', 'ask'],
  enrollment: 'enrolled',
};

function store(first: Partial<UpdateNews> = {}, channel: Channel = 'canary') {
  let news = { ...NEWS, ...first };
  const saved: UpdateChoice[] = [];
  const told = { changes: 0, installs: 0, checks: 0, retries: 0 };
  const shown: string[] = [];
  const control = createUpdateControl({
    channel,
    changed: () => void (told.changes += 1),
  });
  control.attach({
    read: () => news,
    prefer(choice) {
      saved.push(choice);
      news = { ...news, ...choice };
    },
    check: () => void (told.checks += 1),
    retry: () => void (told.retries += 1),
    accept: (version) => void shown.push(`accept ${version}`),
    install: async () => (told.installs += 1) > 0,
  });
  const set = (next: Partial<UpdateNews>) => {
    news = { ...news, ...next };
  };
  const items = (vi = false) => {
    const { update } = control.read();
    assert.ok(update);
    const [menu] = updateItems(control, update, vi, {
      openSettings: () => void shown.push('settings'),
      showNotice: () => void shown.push('notice'),
    }).slice(-1);
    return (menu?.submenu ?? []) as MenuItemConstructorOptions[];
  };
  const item = (label: string, vi = false) => {
    const found = items(vi).find((one) => one.label === label);
    assert.ok(found, label);
    return found;
  };
  const click = (label: string, checked = false) =>
    Reflect.apply(item(label).click ?? assert.fail, undefined, [{ checked }]);
  const top = () => {
    const { update } = control.read();
    assert.ok(update);
    return updateItems(control, update, false, {
      openSettings: () => void shown.push('settings'),
      showNotice: null,
    });
  };
  return { click, control, item, items, saved, set, shown, told, top };
}

test('turning updates on begins with "When idle"', () => {
  const { control, saved } = store({ when: 'ask' });
  assert.equal(control.auto(true), true);
  assert.deepEqual(saved, [{ auto: true, when: 'idle' }]);
  assert.equal(control.auto('yes'), false);
  assert.equal(saved.length, 1);
});

test('an older partial choice stays as it is until somebody chooses', () => {
  const { control, item, items, saved } = store({ auto: true, when: null });
  assert.equal(control.auto(true), true);
  assert.deepEqual(saved, []);
  const marked = items().filter(({ checked }) => checked);
  assert.deepEqual(
    marked.map(({ label }) => label),
    [updatesEn['appUpdates.auto']]
  );
  assert.equal(item(updatesEn['appUpdates.whenAsk']).enabled, true);
  assert.equal(control.when('ask'), true);
  assert.deepEqual(saved, [{ auto: true, when: 'ask' }]);
  // The same one again writes nothing.
  assert.equal(control.when('ask'), true);
  assert.equal(saved.length, 1);
});

test('a time that this app has not, or while updates are off, is refused', () => {
  const { control, items, saved, set } = store();
  assert.equal(control.when('ask'), false);
  set({ auto: true });
  for (const wrong of ['quit', 'now', null, {}])
    assert.equal(control.when(wrong), false);
  assert.deepEqual(saved, []);
  const quit = updatesEn['appUpdates.whenQuit'];
  assert.ok(items().every(({ label }) => label !== quit));
});

test('only a verified version can be installed, from the menu too', async () => {
  const { control, item, set, told } = store();
  for (const is of [
    'idle',
    'checking',
    'none',
    'loading',
    'available',
    'preparing',
    'installing',
  ] as const) {
    set({ is });
    assert.equal(await control.install(), false, is);
    assert.equal(item(updatesEn['appUpdates.install']).enabled, false, is);
  }
  assert.equal(told.installs, 0);
  set({ is: 'ready', available: '53' });
  assert.equal(item(updatesEn['appUpdates.install']).enabled, true);
  assert.ok(item('New version: 53'));
  assert.equal(await control.install(), true);
  assert.equal(told.installs, 1);
});

test('the menu and Settings share one state, in both languages', () => {
  const { click, control, item } = store({ checkedAt: 1 });
  click(updatesEn['appUpdates.auto'], true);
  assert.equal(control.read().update?.auto, true);
  assert.equal(item(updatesVi['appUpdates.whenIdle'], true).checked, true);
  assert.equal(updatesVi['appUpdates.whenIdle'], 'Khi không dùng Tuturuuu');
  assert.ok(item(updatesVi['appUpdates.enrolled'], true));
});

test('"Check for updates" is in the menu itself, and shows its answer', () => {
  const { shown, told, top } = store();
  const [check, updates] = top();
  assert.equal(check?.label, 'Check for updates');
  assert.equal(updates?.label, updatesEn['appUpdates.title']);
  Reflect.apply(check?.click ?? assert.fail, undefined, []);
  assert.equal(told.checks, 1);
  assert.deepEqual(shown, ['settings']);
});

test('a fault offers another try only where it can help', () => {
  const { click, control, item, items, set, told } = store();
  assert.equal(control.retry(), false);
  set({ is: 'failed', failed: 'check', why: 'offline', canRetry: true });
  assert.ok(item(updatesEn['appUpdates.failedCheck']));
  assert.ok(item(updatesEn['appUpdates.offline']));
  click(updatesEn['appUpdates.retry']);
  assert.equal(told.retries, 1);
  set({ why: 'blocked', canRetry: false });
  assert.equal(control.retry(), false);
  const retry = updatesEn['appUpdates.retry'];
  assert.ok(items().every(({ label }) => label !== retry));
});

test('the menu tells an expired offer calmly, in both languages', () => {
  const offerEndedAt = Date.UTC(2025, 5, 15, 7);
  const { items } = store({
    is: 'unoffered',
    offerEndedAt,
    enrollment: 'unknown',
  });
  for (const [vi, words] of [
    [false, updatesEn],
    [true, updatesVi],
  ] as const) {
    const labels = items(vi).map(({ label }) => label ?? '');
    assert.equal(labels[0], words['appUpdates.unoffered']);
    const [ended] = words['appUpdates.offerEnded'].split('{when}');
    const line = labels.find((label) => label.startsWith(ended!));
    assert.ok(line?.includes('2025'));
    assert.ok(
      labels.includes(
        `${words['appUpdates.enrollment']}: ${words['appUpdates.enrollUnknown']}`
      )
    );
    for (const key of ['none', 'failedCheck', 'unknown', 'retry'] as const)
      assert.ok(!labels.includes(words[`appUpdates.${key}`]));
    const install = items(vi).find(
      ({ label }) => label === words['appUpdates.install']
    );
    assert.equal(install?.enabled, false);
  }
});

test('a yes counts only for the version that was shown', () => {
  const { control, set, shown } = store();
  assert.equal(control.accept('53'), false);
  set({ is: 'available', available: '53' });
  assert.equal(control.read().canAccept, true);
  for (const wrong of ['52', null, undefined, {}])
    assert.equal(control.accept(wrong), false);
  assert.equal(control.accept('53'), true);
  assert.deepEqual(shown, ['accept 53']);
});

test('more progress alone does not draw the menu again, and odd numbers go', () => {
  const at = { ...NEWS, is: 'loading' as UpdateNews['is'], available: '53' };
  let changes = 0;
  let moves = 0;
  const control = createUpdateControl({
    channel: 'canary',
    changed: () => void (changes += 1),
    moved: () => void (moves += 1),
  });
  const announce = control.attach({
    read: () => at,
    prefer() {},
    check() {},
    retry() {},
    install: async () => false,
  });
  assert.deepEqual([changes, moves], [1, 0]);
  const progressOf = (done: number, total: number | null) => {
    at.progress = { done, total };
    announce();
    return control.read().update?.progress;
  };
  assert.deepEqual(progressOf(5, 10), { done: 5, total: 10 });
  assert.deepEqual(progressOf(11, 10), { done: 10, total: 10 });
  assert.deepEqual(progressOf(5, 0), { done: 5, total: null });
  assert.equal(progressOf(Number.NaN, 10), null);
  assert.deepEqual([changes, moves], [1, 4]);
  at.is = 'preparing';
  announce();
  assert.equal(control.read().update?.progress, null);
  assert.deepEqual([changes, moves], [2, 4]);
});

test('a choice that could not be saved is told as such', (t) => {
  t.mock.method(console, 'warn', () => {});
  const control = createUpdateControl({ channel: 'canary', changed() {} });
  control.attach({
    read: () => NEWS,
    prefer() {
      throw new Error('disk full');
    },
    check() {},
    retry() {},
    install: async () => false,
  });
  assert.equal(control.auto(true), false);
});

test('everybody sees Stable and Nightly, and the rest only after a yes of now', async () => {
  const { control } = store({}, 'nightly');
  assert.deepEqual(control.read().channels, {
    current: 'nightly',
    choices: ['stable', 'nightly'],
    ready: [],
    canOpen: false,
    opening: null,
  });
  await assert.rejects(control.open('stable'));
  let allowed: PrivateChannel[] = ['canary'];
  let answer = allowed;
  const opened: Channel[] = [];
  let files: Channel[] = ['canary'];
  control.channels({
    allowed: () => allowed,
    ready: () => files,
    refresh: async () => void (allowed = answer),
    async open(to) {
      assert.equal(control.read().channels.opening, to);
      opened.push(to);
      return true;
    },
  });
  assert.deepEqual(control.read().channels.choices, [
    'stable',
    'nightly',
    'canary',
  ]);
  for (const wrong of ['dev', 'nightly', 'https://example.com', null])
    await assert.rejects(control.open(wrong));
  assert.equal(await control.open('canary'), true);
  // Everybody sees it, but nobody can open what has no file.
  assert.deepEqual(control.read().channels.ready, ['canary']);
  await assert.rejects(control.open('stable'));
  files = ['canary', 'stable', 'dev'];
  assert.deepEqual(control.read().channels.ready, ['stable', 'canary']);
  assert.equal(await control.open('stable'), true);
  // The page still shows it, but the server says no by now.
  answer = [];
  await assert.rejects(control.open('canary'));
  assert.deepEqual(opened, ['canary', 'stable']);
  assert.equal(control.read().channels.opening, null);
});

const feed = (version: string) =>
  JSON.stringify({
    currentRelease: version,
    releases: [
      { version, updateTo: { version, pub_date: '2026-12-25T01:00:00.000Z' } },
    ],
  });
const turn = () => new Promise((resolve) => setImmediate(resolve));

function publicApp(t: TestContext, choice?: UpdateChoice) {
  const path = join(temporary(t), 'updates.json');
  if (choice) writeFileSync(path, JSON.stringify(choice));
  const log: string[] = [];
  const at = {
    now: { is: 'idle', at: null } as UpdateNow,
    text: feed('1.0.2'),
    idle: false,
    online: true,
    refused: false,
    declined: false,
    fails: false,
    time: 5,
    /** Keeps the answer of the feed back until it is there. */
    held: null as Promise<void> | null,
    /** All that was shown, one after the other. */
    states: [] as UpdateNews['is'][],
  };
  const updates = createPublicUpdates({
    updater: {
      status: 'enabled',
      get now() {
        return at.now;
      },
      get isRefused() {
        return at.refused;
      },
      get isDeclined() {
        return at.declined;
      },
      again() {
        at.declined = false;
        at.now = { is: 'idle', at: null };
      },
      check: () => void log.push('download'),
      install: () => true,
    },
    version: '1.0.1',
    file: new ChoiceFile(path),
    async load() {
      await at.held;
      if (at.fails) throw new Error('no answer');
      return at.text;
    },
    isOnline: () => at.online,
    looks() {},
    isIdle: () => at.idle,
    restart: async () => void log.push('restart'),
    installNow: () => log.push('install') > 0,
    changed() {
      at.states.push(updates.driver.read().is);
    },
    now: () => at.time,
  });
  const become = (is: UpdateNow['is']) => {
    at.now = { is, at: 5 };
    updates.heard();
    at.states.push(updates.driver.read().is);
  };
  return { ...updates, at, become, log, path };
}

test('without a choice macOS goes on as before: it loads, and installs on quit', async (t) => {
  const { at, become, driver, log, look, settle } = publicApp(t);
  await look();
  become('loading');
  become('ready');
  at.idle = true;
  await settle();
  assert.deepEqual(log, ['download']);
  const news = driver.read();
  assert.deepEqual([news.auto, news.when], [true, 'quit']);
  assert.deepEqual([news.current, news.available], ['1.0.1', '1.0.2']);
  assert.equal(news.checkedAt, 5);
});

test('without the OK of an administrator only the person tries again', async (t) => {
  const { at, become, driver, log, look } = publicApp(t);
  await look();
  become('loading');
  become('ready');
  at.declined = true;
  become('failed');
  const { is, failed, why, canRetry } = driver.read();
  assert.deepEqual(
    [is, failed, why, canRetry],
    ['failed', 'install', 'declined', true]
  );
  await look();
  assert.deepEqual(log, ['download']);
  driver.retry();
  await turn();
  await turn();
  assert.equal(at.declined, false);
  assert.deepEqual(log, ['download', 'download']);
});

test('"When idle" restarts only once nobody works', async (t) => {
  const { at, become, log, look, settle } = publicApp(t, {
    auto: true,
    when: 'idle',
  });
  await look();
  become('ready');
  await settle();
  assert.deepEqual(log, ['download']);
  at.idle = true;
  await settle();
  assert.deepEqual(log, ['download', 'restart']);
});

test('"Ask first" loads nothing before a yes, and never restarts by itself', async (t) => {
  const { at, become, driver, log, look, settle } = publicApp(t, {
    auto: true,
    when: 'ask',
  });
  await look();
  assert.equal(driver.read().is, 'available');
  assert.equal(await driver.install(), false);
  driver.accept?.('1.0.3');
  // The next look by the clock leaves the offer where it is.
  await look();
  assert.deepEqual(log, []);
  const again = look();
  assert.equal(driver.read().is, 'available');
  driver.accept?.('1.0.2');
  await again;
  assert.equal(driver.read().is, 'loading');
  assert.deepEqual(log, ['download']);
  // macOS looks once more first. The person sees one step, not two.
  become('checking');
  assert.equal(driver.read().is, 'loading');
  become('loading');
  assert.equal(driver.read().available, '1.0.2');
  become('ready');
  at.idle = true;
  await settle();
  assert.deepEqual(log, ['download']);
  assert.equal(await driver.install(), true);
  assert.deepEqual(log, ['download', 'install']);
});

test('while updates are off, only a check by hand looks, and it waits too', async (t) => {
  const { driver, log, look } = publicApp(t, { auto: false, when: 'idle' });
  await look();
  assert.equal(driver.read().is, 'idle');
  driver.check();
  // The second one joins the first.
  driver.check();
  await turn();
  await turn();
  assert.equal(driver.read().is, 'available');
  assert.deepEqual(log, []);
});

test('a fault says why, is never "newest", and keeps the last good check', async (t) => {
  const { at, driver, look } = publicApp(t, { auto: true, when: 'ask' });
  at.text = feed('1.0.1');
  await look();
  assert.equal(driver.read().is, 'none');
  at.time = 9;
  const failure = () => {
    const { is, failed, why, canRetry, checkedAt } = driver.read();
    return [is, failed, why, canRetry, checkedAt];
  };
  at.text = '';
  await look();
  assert.deepEqual(failure(), ['failed', 'check', 'server', true, 5]);
  at.fails = true;
  await look();
  assert.deepEqual(failure(), ['failed', 'check', 'offline', true, 5]);
  at.fails = false;
  at.text = feed('1.0.2');
  driver.retry();
  await turn();
  await turn();
  assert.equal(driver.read().is, 'available');
  assert.equal(driver.read().why, null);
});

for (const when of ['quit', 'idle'] as const)
  test(`an old "newest version" never stands in for a new check: ${when}`, async (t) => {
    const { at, become, driver, look } = publicApp(t, { auto: true, when });
    at.text = feed('1.0.1');
    await look();
    become('checking');
    become('none');
    assert.equal(driver.read().is, 'none');
    at.time = 9;

    for (const breaks of [
      () => void (at.fails = true),
      () => void ([at.fails, at.text] = [false, '{']),
    ]) {
      breaks();
      at.states.length = 0;
      await look();
      // macOS was asked and has not said anything yet.
      assert.equal(driver.read().is, 'checking');
      become('checking');
      become('failed');
      assert.deepEqual([...new Set(at.states)], ['checking', 'failed']);
      assert.equal(driver.read().checkedAt, 5);
      // The next one may fail at once, without a word that it began.
      await look();
      assert.equal(driver.read().is, 'checking');
      become('failed');
      assert.equal(driver.read().is, 'failed');
    }
  });

test('a check that a choice cuts off brings back the failure before it', async (t) => {
  const { at, become, driver, log, look } = publicApp(t, {
    auto: true,
    when: 'quit',
  });
  at.text = feed('1.0.1');
  await look();
  become('checking');
  become('none');
  at.time = 9;
  at.fails = true;
  driver.prefer({ auto: true, when: 'ask' });
  await turn();
  const failed = driver.read();
  assert.deepEqual([failed.is, failed.why], ['failed', 'offline']);

  let answer = () => {};
  at.held = new Promise((resolve) => {
    answer = resolve;
  });
  at.states.length = 0;
  driver.retry();
  assert.equal(driver.read().is, 'checking');
  driver.prefer({ auto: false, when: 'ask' });
  answer();
  await turn();
  await turn();
  assert.deepEqual([...new Set(at.states)], ['checking', 'failed']);
  assert.deepEqual(driver.read(), { ...failed, auto: false });
  assert.equal(failed.checkedAt, 5);
  assert.equal(log.length, 1);
});

test('a yes shows as loading, whatever macOS said before', async (t) => {
  const { at, become, driver, look } = publicApp(t, {
    auto: true,
    when: 'quit',
  });
  at.text = feed('1.0.1');
  await look();
  become('none');
  driver.prefer({ auto: true, when: 'ask' });
  await turn();
  at.text = feed('1.0.2');
  await look();
  driver.accept?.('1.0.2');
  assert.equal(driver.read().is, 'loading');
});

test('a step of macOS that fails is named, and a yes is not asked for twice', async (t) => {
  const { at, become, driver, log, look } = publicApp(t, {
    auto: true,
    when: 'ask',
  });
  await look();
  driver.accept?.('1.0.2');
  become('checking');
  become('loading');
  at.online = false;
  become('failed');
  const news = driver.read();
  assert.deepEqual(
    [news.is, news.failed, news.why, news.available],
    ['failed', 'download', 'offline', '1.0.2']
  );
  driver.retry();
  assert.deepEqual(log, ['download', 'download']);
  become('checking');
  become('loading');
  // What macOS loaded is not ours. Another try would load the same.
  at.refused = true;
  become('failed');
  const refused = driver.read();
  assert.deepEqual(
    [refused.failed, refused.why, refused.canRetry],
    ['prepare', 'refused', false]
  );
  driver.retry();
  assert.equal(log.length, 2);
});

test('a damaged file turns nothing on, and a choice is on the disk', (t) => {
  const path = join(temporary(t), 'updates.json');
  for (const odd of ['', '{}', '{"auto":true}', '{"auto":1,"when":"idle"}']) {
    writeFileSync(path, odd);
    assert.equal(new ChoiceFile(path).now.auto, false, odd);
  }
  const file = new ChoiceFile(path);
  file.choose({ auto: true, when: 'ask' });
  file.checked(7);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {
    auto: true,
    when: 'ask',
    checkedAt: 7,
  });
  assert.equal(new ChoiceFile(path, 6).now.checkedAt, null);
});
