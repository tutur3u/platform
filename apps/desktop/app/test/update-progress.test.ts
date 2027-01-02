import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { AppWindow } from '../src/main/app-window.ts';
import { BAR_STYLE } from '../src/main/bar-style.ts';
import { SIDE_STYLE } from '../src/main/side/style.ts';
import { createUpdateControl } from '../src/main/updates/control.ts';
import { LaterFile } from '../src/main/updates/later-file.ts';
import { createNotice } from '../src/main/updates/notice.ts';
import { NOTICE_PAGE } from '../src/main/updates/notice-page.ts';
import {
  badgeOf,
  noticeOf,
  updatedNotice,
} from '../src/main/updates/notice-state.ts';
import { type Stay, stays } from '../src/main/updates/stays.ts';
import type { NoticeAct, NoticeState } from '../src/shared/update-notice.ts';
import type { UpdateNews } from '../src/shared/updates.ts';
import { BaseWindow, seen, View } from './fake-electron.ts';
import { temporary } from './this-mac-help.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { createNoticeView } = await import('../src/main/updates/notice-view.ts');
const { setLocked } = await import('../src/main/lock/state.ts');

const NEWS: UpdateNews = {
  is: 'none',
  current: '52',
  available: null,
  progress: null,
  failed: null,
  why: null,
  canRetry: false,
  checkedAt: null,
  auto: true,
  when: 'ask',
  modes: ['idle', 'ask'],
  enrollment: null,
};
const news = (more: Partial<UpdateNews>): UpdateNews => ({
  ...NEWS,
  available: '53',
  ...more,
});
const none = { canAccept: false, stayed: null };
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('a check alone makes no notice, and neither does its failure', () => {
  for (const is of ['idle', 'checking', 'none'] as const)
    assert.equal(noticeOf(news({ is }), false, none), null, is);
  const failed = news({ is: 'failed', failed: 'check', why: 'offline' });
  assert.equal(noticeOf(failed, false, none), null);
  const unknown = news({ is: 'ready', available: null });
  assert.equal(noticeOf(unknown, false, none), null);
  assert.equal(noticeOf(null, false, none), null);
});

test('the bar has a number only for an amount that is known', () => {
  const loading = (progress: UpdateNews['progress']) =>
    noticeOf(news({ is: 'loading', progress }), false, none);
  const almost = loading({ done: 99_900_000, total: 100_000_000 });
  assert.equal(almost?.share, 99);
  assert.match(almost?.detail ?? '', /99%/);
  assert.equal(loading({ done: 5_000_000, total: null })?.share, null);
  assert.equal(loading(null)?.share, null);
  for (const is of ['loading', 'preparing', 'installing'] as const) {
    const state = noticeOf(news({ is }), false, none);
    assert.equal(state?.isBusy, true, is);
    assert.equal(state?.main, null, is);
  }
});

test('each step has its words and its one button, in both languages', () => {
  const ready = news({ is: 'ready' });
  const en = noticeOf(ready, false, none);
  assert.equal(en?.title, 'Version 53 is ready');
  assert.deepEqual(en?.main, { act: 'install', label: 'Restart to update' });
  assert.equal(en?.later, 'Later');
  const vi = noticeOf(ready, true, none);
  assert.equal(vi?.title, 'Phiên bản 53 đã sẵn sàng');
  assert.equal(vi?.main?.label, 'Khởi động lại để cập nhật');
  assert.equal(vi?.later, 'Để sau');

  const waits = news({ is: 'available' });
  assert.equal(noticeOf(waits, false, none), null);
  const asks = noticeOf(waits, false, { ...none, canAccept: true });
  assert.equal(asks?.main?.act, 'accept');

  const failed = { is: 'failed', failed: 'download', why: 'space' } as const;
  const again = noticeOf(news({ ...failed, canRetry: true }), false, none);
  assert.equal(again?.main?.act, 'retry');
  assert.match(again?.detail ?? '', /free space/);
  assert.equal(noticeOf(news(failed), false, none)?.main, null);
});

function notices(t: TestContext, first: Partial<UpdateNews> = {}) {
  const at = {
    news: news({ is: 'loading', ...first }),
    goes: true,
    why: null as Stay | null,
    window: { notices: {} } as AppWindow | null,
  };
  const path = join(temporary(t), 'update-later.json');
  const log: string[] = [];
  const shown: NoticeState[] = [];
  let press = (_act: NoticeAct) => {};
  let draws = () => {};
  let crash = () => {};
  const control = createUpdateControl({
    channel: 'canary',
    changed: () => notice.draw(),
    moved: () => notice.moved(),
  });
  const start = () =>
    createNotice({
      control,
      later: new LaterFile(path),
      isVi: () => false,
      openNews: () => void log.push('news'),
      window: () => at.window,
      view(window, does, shows) {
        log.push('open');
        press = does;
        draws = () => {
          isShown = true;
          shows();
        };
        let isShown = false;
        let isClosed = false;
        crash = () => {
          isClosed = true;
        };
        return {
          window,
          get isClosed() {
            return isClosed;
          },
          get isShown() {
            return isShown;
          },
          show: (state) => void shown.push(state),
          focus: () => void log.push('focus'),
          close() {
            isClosed = true;
            log.push('close');
          },
        };
      },
    });
  let notice = start();
  const announce = control.attach({
    read: () => at.news,
    prefer() {},
    check() {},
    retry: () => void log.push('retry'),
    accept: (version) => void log.push(`accept ${version}`),
    async install() {
      log.push('install');
      stays.begin('press');
      if (at.why) stays.because(at.why);
      stays.end(at.goes);
      return at.goes;
    },
  });
  const become = (next: Partial<UpdateNews>) => {
    at.news = news({ ...next });
    announce();
  };
  const restart = () => {
    notice = start();
    notice.draw();
  };
  return {
    ...{ announce, at, become, log, path, restart, shown },
    notice: () => notice,
    crash: () => crash(),
    draws: () => draws(),
    press: (act: NoticeAct) => press(act),
  };
}

test('one notice goes through all steps, also for a version that is here at the start', (t) => {
  const { become, log, shown } = notices(t, { is: 'preparing' });
  assert.deepEqual(log, []);
  become({ is: 'ready' });
  assert.deepEqual(log, ['open']);
  assert.deepEqual(
    shown.map(({ title }) => title),
    ['Version 53 is ready']
  );
  become({ is: 'none', available: null });
  assert.deepEqual(log, ['open', 'close']);
});

test('the progress is drawn a few times a second and not more', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { announce, at, notice, shown } = notices(t);
  notice().show();
  assert.equal(shown.length, 1);
  for (let done = 1; done <= 50; done += 1) {
    at.news = news({ is: 'loading', progress: { done, total: 100 } });
    announce();
  }
  assert.equal(shown.length, 1);
  t.mock.timers.tick(250);
  assert.equal(shown.length, 2);
  assert.equal(shown[1]?.share, 50);
});

test('"Later" holds for this version after a new start, and another one shows', (t) => {
  const { become, log, notice, path, press, restart } = notices(t, {
    is: 'ready',
  });
  press('later');
  assert.deepEqual(log.splice(0), ['open', 'close']);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { version: '53' });
  restart();
  become({ is: 'loading' });
  become({ is: 'ready' });
  assert.deepEqual(log, []);
  // The menu can still bring it back, with the keyboard in it.
  assert.equal(notice().hasNews, true);
  notice().show();
  assert.deepEqual(log.splice(0), ['open', 'focus']);
  press('later');
  become({ is: 'loading', available: '54' });
  assert.deepEqual(log.splice(0), ['close']);
  become({ is: 'ready', available: '54' });
  assert.deepEqual(log, ['open']);
});

test('a damaged file shows the notice once more', (t) => {
  const path = join(temporary(t), 'update-later.json');
  for (const odd of ['', '[]', '{"version":5}', 'null']) {
    writeFileSync(path, odd);
    assert.equal(new LaterFile(path).has('53'), false, odd);
  }
});

test('a restart that does not go ahead is said, and can be asked for again', async (t) => {
  const { at, log, press, shown } = notices(t, { is: 'ready' });
  at.goes = false;
  press('install');
  await tick();
  assert.match(shown.at(-1)?.detail ?? '', /still open/);
  at.why = 'writing';
  press('install');
  await tick();
  assert.match(shown.at(-1)?.detail ?? '', /Mira is still writing/);
  assert.equal(shown.at(-1)?.main?.act, 'install');
  at.goes = true;
  press('install');
  await tick();
  assert.equal(shown.at(-1)?.detail, '');
  assert.equal(log.filter((one) => one === 'install').length, 3);
});

test('without a window nothing is drawn, and a new one gets the notice', (t) => {
  const { at, log, notice } = notices(t, { is: 'ready' });
  at.window = null;
  notice().draw();
  at.window = { notices: {} } as AppWindow;
  notice().draw();
  assert.deepEqual(log, ['open', 'close', 'open']);
});

test('the word about an update has a way to what is new and an X', () => {
  const en = updatedNotice('1.1.2.270101.0003', false);
  assert.equal(en.title, 'Updated to 1.1.2.270101.0003');
  assert.deepEqual(en.main, { act: 'news', label: 'What’s new' });
  assert.equal(en.later, 'Close');
  const vi = updatedNotice('1.2.0', true);
  assert.equal(vi.title, 'Đã cập nhật lên 1.2.0');
  assert.deepEqual(vi.main, { act: 'news', label: 'Có gì mới' });
  assert.equal(vi.later, 'Đóng');
});

test('it goes with the X, with the page of the news, and with its window', (t) => {
  const { at, draws, log, notice, press, shown } = notices(t, {
    ...{ is: 'none', available: null },
  });
  const moves: unknown[] = [];
  const tells = () => {
    const word = notice().tellUpdated('53', () => moves.push(word?.is));
    return word;
  };
  const first = tells();
  assert.equal(first?.is, 'coming');
  draws();
  assert.equal(first?.is, 'shown');
  assert.equal(shown.at(-1)?.title, 'Updated to 53');
  press('later');
  press('later');
  assert.deepEqual(log.splice(0), ['open', 'close']);
  assert.equal(first?.is, 'answered');
  tells();
  press('news');
  assert.deepEqual(log.splice(0), ['open', 'close', 'news']);
  tells();
  notice().toldUpdated();
  assert.deepEqual(log.splice(0), ['open', 'close']);
  assert.deepEqual(moves, ['shown', 'answered', 'answered', 'answered']);
  const last = tells();
  at.window = { notices: {} } as AppWindow;
  notice().draw();
  notice().draw();
  assert.deepEqual(log.splice(0), ['open', 'close']);
  assert.equal(last?.is, 'gone');
  at.window = null;
  assert.equal(tells(), null);
  assert.equal(moves.length, 4);
});

test('a view that is lost takes its word along, and no redraw brings it back', (t) => {
  const { crash, draws, log, notice, press, shown } = notices(t, {
    ...{ is: 'none', available: null },
  });
  const moves: string[] = [];
  const tells = () =>
    notice().tellUpdated('53', () => void moves.push('moved'));
  const first = tells();
  crash();
  assert.equal(first?.is, 'gone');
  // New colours or another language draw again.
  notice().draw();
  notice().draw();
  assert.deepEqual([log.splice(0), shown.length], [['open', 'close'], 1]);
  const second = tells();
  assert.equal(second?.is, 'coming');
  // Lost again, and the next word comes before anything is drawn.
  crash();
  const third = tells();
  assert.deepEqual([second?.is, third?.is], ['gone', 'coming']);
  draws();
  press('later');
  assert.equal(third?.is, 'answered');
  assert.deepEqual(moves, ['moved', 'moved']);
  assert.deepEqual(log, ['open', 'close', 'open', 'close']);
});

test('the next version comes before the word about this one', (t) => {
  const { become, log, notice, press, shown } = notices(t, { is: 'ready' });
  const tells = () => notice().tellUpdated('52', () => {});
  assert.equal(tells(), null);
  press('later');
  // Nobody is told of the next one, so there is room.
  const word = tells();
  assert.equal(word?.is, 'coming');
  assert.equal(shown.at(-1)?.title, 'Updated to 52');
  become({ is: 'loading', available: '54' });
  // While it loads, only the button tells of it.
  assert.equal(shown.at(-1)?.title, 'Updated to 52');
  become({ is: 'ready', available: '54' });
  assert.equal(shown.at(-1)?.title, 'Version 54 is ready');
  // It was never read, so it may come again later.
  assert.equal(word?.is, 'gone');
  become({ is: 'none', available: null });
  assert.deepEqual(log, ['open', 'close', 'open', 'close']);
});

function aView() {
  const window = new BaseWindow();
  const stage = new View();
  let left = 0;
  let clock = 0;
  let showed = 0;
  const acts: NoticeAct[] = [];
  const app = {
    window,
    notices: {
      add: (view: View) => stage.addChildView(view),
      remove: (view: View) => stage.removeChildView(view),
      leave: () => void (left += 1),
    },
  } as unknown as AppWindow;
  const view = createNoticeView(
    app,
    (act) => void acts.push(act),
    () => void (showed += 1),
    () => clock
  );
  const contents = seen.contents.at(-1);
  const [card] = stage.children;
  assert.ok(contents && card);
  contents.emit('dom-ready');
  return {
    ...{ acts, card, contents, stage, view, window },
    left: () => left,
    showed: () => showed,
    pass: (ms: number) => {
      clock += ms;
    },
    does: (act: unknown) => contents.ipc.emit('update-notice:do', {}, act),
  };
}
const ready = noticeOf(news({ is: 'ready' }), false, none);

test('the notice takes only its corner, and never the keyboard', () => {
  assert.ok(ready);
  const { card, contents, left, showed, stage, view, window } = aView();
  view.show(ready);
  assert.equal(card.shown, false);
  assert.equal(view.isShown, false);
  for (const wrong of [0, -4, 1.5, 'tall', null])
    contents.ipc.emit('update-notice:height', {}, wrong);
  assert.deepEqual([card.shown, showed()], [false, 0]);
  contents.ipc.emit('update-notice:height', {}, 120);
  assert.deepEqual([card.shown, view.isShown, showed()], [true, true, 1]);
  assert.deepEqual(card.bounds, { x: 912, y: 724, width: 352, height: 120 });
  assert.equal(contents.focused, 0);
  view.focus();
  assert.equal(contents.focused, 1);
  contents.ipc.emit('update-notice:leave', {});
  assert.equal(left(), 1);
  // A page as tall as it likes stays inside of the window.
  contents.ipc.emit('update-notice:height', {}, 5000);
  assert.equal(card.bounds.height, 860 - 32);
  assert.equal(contents.preferences.sandbox, true);
  assert.deepEqual(contents.newWindow(), { action: 'deny' });
  window.destroy();
  assert.deepEqual([view.isClosed, view.isShown], [true, false]);
  assert.equal(contents.destroyed, true);
  assert.equal(stage.children.length, 1);
});

test('only the button that is there counts, and not for a click meant for the page', (t) => {
  assert.ok(ready);
  const { acts, does, pass, view } = aView();
  view.show(ready);
  does('install');
  assert.deepEqual(acts, []);
  pass(500);
  for (const wrong of ['accept', 'retry', 'quit', null, {}]) does(wrong);
  assert.deepEqual(acts, []);
  t.after(() => setLocked(false));
  setLocked(true);
  does('install');
  does('later');
  assert.deepEqual(acts, []);
  setLocked(false);
  does('install');
  does('later');
  assert.deepEqual(acts, ['install', 'later']);
  view.close();
});

test('its page has no script and no network, and hears only real clicks', async () => {
  const { NOTICE_PAGE } = await import('../src/main/updates/notice-page.ts');
  const html = decodeURIComponent(NOTICE_PAGE);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /prefers-reduced-motion/);
  assert.doesNotMatch(html, /<script|https?:/);
  const path = new URL('../src/preload/update-notice.cts', import.meta.url);
  const text = readFileSync(path, 'utf8');
  assert.equal(text.match(/event\.isTrusted/g)?.length, 2);
  assert.doesNotMatch(text, /contextBridge/);
});

test('the X stands beside the title, and the row below is only for an answer', () => {
  const page = decodeURIComponent(NOTICE_PAGE);
  const [header = ''] = page.match(/<header>.*<\/header>/su) ?? [];
  assert.match(header, /<h1 id="title"/u);
  assert.match(header, /<button type="button" id="later" hidden><svg/u);
  const [footer = ''] = page.match(/<footer hidden>.*<\/footer>/su) ?? [];
  assert.match(footer, /id="main"/u);
  assert.doesNotMatch(footer, /later/u);
});

test('the round button has the state and the percentage of each step', () => {
  const of = (more: Partial<UpdateNews>) => badgeOf(news(more), false, false);
  const loading = (done: number, total: number | null) =>
    of({ is: 'loading', progress: { done, total } });
  for (const [done, share] of [
    [0, 0],
    [40, 40],
    [100, 100],
  ] as const) {
    const badge = loading(done, 100);
    assert.deepEqual([badge?.look, badge?.share], ['busy', share]);
    assert.equal(badge?.label, `Downloading version 53 · ${share}%`);
  }
  assert.deepEqual(loading(40, null), {
    ...{ look: 'busy', share: null, label: 'Downloading version 53' },
  });
  // A size alone gives no percentage.
  const sized = of({ is: 'loading', size: 180_000_000 });
  assert.deepEqual(
    [sized?.share, sized?.label],
    [null, 'Downloading version 53 · 180 MB']
  );
  assert.equal(of({ is: 'preparing' })?.look, 'busy');
  assert.deepEqual(of({ is: 'ready' }), {
    ...{ look: 'ready', share: 100, label: 'Version 53 is ready' },
  });
  assert.equal(of({ is: 'ready', putOff: true })?.look, 'ready');
  const put = noticeOf(news({ is: 'ready', putOff: true }), false, none);
  assert.match(put?.detail ?? '', /next quit/);
  const failed = { is: 'failed', failed: 'download', why: 'space' } as const;
  assert.equal(of(failed)?.look, 'failed');
  assert.equal(of({ is: 'failed', failed: 'check', why: 'offline' }), null);
  assert.equal(of({ is: 'none', available: null }), null);
  assert.equal(of({ is: 'available' }), null);
  assert.equal(
    badgeOf(news({ is: 'available' }), false, true)?.look,
    'available'
  );
});

test('the card comes during a download only when it is asked for', (t) => {
  const { log, notice, press, shown } = notices(t);
  assert.deepEqual(log, []);
  notice().show({ x: 8, y: 500, width: 32, height: 32 });
  assert.deepEqual(log.splice(0), ['open', 'focus']);
  assert.equal(shown.at(-1)?.title, 'Downloading version 53');
  press('later');
  assert.deepEqual(log, ['close']);
});

test('the round button is drawn only with colours that the sidebar is given', () => {
  const rules = BAR_STYLE.split('\n').filter((line) => /\.up\b/.test(line));
  assert.ok(rules.length > 5);
  for (const [, name] of rules.join('\n').matchAll(/var\((--[a-z-]+)/g))
    assert.match(name ?? '', /^--(side|share$|turn$|border$|background$)/);
});

test('with nothing to update there is no button, folded or not', () => {
  // No updater or updates switched off, no update, and no connection.
  const offline = { is: 'failed', failed: 'check', why: 'offline' } as const;
  assert.equal(badgeOf(null, false, false), null);
  for (const more of [{ is: 'none' }, { is: 'checking' }, offline] as const)
    assert.equal(badgeOf(news(more), false, false), null);

  // Classes and attributes count for more than element names.
  const weight = (selector: string) =>
    selector.match(/\.[\w-]+|\[[^\]]+\]|:root/g)?.length ?? 0;
  const lines = BAR_STYLE.split('\n');
  const ruleOf = (start: string) =>
    lines.findIndex((line) => line.startsWith(start));
  const hides = ruleOf(':root:is(:not([data-update]), [data-update=none])');
  assert.ok(hides > ruleOf(':root:not([data-update=none]) .foot .up {'));
  // :root, one attribute, .foot and .up.
  const folded = lines[ruleOf(':root[data-folded=yes] :is(.apps button,')];
  assert.ok(4 > weight(folded?.split('{')[0]?.split(',')[0] ?? ''));
});

test('what a folded sidebar hides stays hidden', () => {
  const weight = (selector: string) =>
    selector.match(/\.[\w-]+|\[[^\]]+\]|:root/g)?.length ?? 0;
  const first = (start: string) =>
    SIDE_STYLE.split('\n').find((line) => line.startsWith(start)) ?? '';
  // It has to count for more than the rule that shows every button there.
  const shows = first(':root[data-folded=yes] .side button {');
  const hides = first(':root[data-folded=yes] .side button.side-apps {');
  assert.ok(
    weight(hides.split('{')[0] ?? '') > weight(shows.split('{')[0] ?? '')
  );
});
