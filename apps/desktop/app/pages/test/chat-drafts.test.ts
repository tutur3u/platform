import { afterEach, expect, test } from 'bun:test';
import { Failed } from '../../src/main/chat/engine';
import { KeptText } from '../../src/main/chat/kept-text';
import { makeDrafts } from '../src/ui/routes/chat/drafts';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const CHAT = '33333333-3333-4333-8333-333333333333';
const before = globalThis.window;
afterEach(() => {
  globalThis.window = before;
});
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The app beside the page, with the real keeper of these texts. */
function anApp() {
  const now = {
    isOpen: true,
    person: null as string | null,
    fails: false,
    refused: false,
  };
  const kept = new KeptText({
    person: () => now.person,
    isOpen: () => now.isOpen,
  });
  const calls: { name: string; text?: string }[] = [];
  let news = () => {};
  let clear: (why?: 'account') => void = () => {};
  /** A page of its own. Gives what the app asks it before it leaves. */
  const open = (soon = 5) => {
    let save = async () => true;
    let isThere = true;
    const since = kept.accounts;
    let delay: Promise<void> | undefined;
    globalThis.window = {
      tuturuuu: {
        async call(
          name: string,
          values: { chat: string | null; text: string; whose: string }
        ) {
          if (!isThere) throw new Error('The page is gone');
          calls.push({ name, text: values.text });
          if (!now.isOpen || now.fails) return { ok: false, why: 'failed' };
          if (name === 'chat.keepUnsent' && now.refused)
            return { ok: true, value: { value: false } };
          try {
            const value =
              name === 'chat.unsent'
                ? await kept.read(PROJECT, values.chat)
                : await kept.keep(
                    values.whose,
                    PROJECT,
                    values.chat,
                    values.text
                  );
            if (typeof value === 'boolean')
              return { ok: true, value: { value } };
            const pending = delay;
            delay = undefined;
            await pending;
            return { ok: true, value: { value: { ...value, since } } };
          } catch (error) {
            return { ok: true, value: { code: (error as Failed).message } };
          }
        },
        onSave(run: () => Promise<boolean>) {
          save = run;
          return () => {};
        },
        onChange(run: () => void) {
          news = run;
          return () => {};
        },
        onClear(run: (why?: 'account') => void) {
          clear = run;
          return () => {};
        },
      },
    } as never;
    const drafts = makeDrafts(soon, 10);
    /** The app asks whether everything is safe. Only then the page goes. */
    const leave = async () => {
      const may = await save();
      if (may) isThere = false;
      return may;
    };
    return {
      drafts,
      leave,
      delayRead(pending: Promise<void>) {
        delay = pending;
      },
    };
  };
  /** Somebody signs in or out, and the app tells the page. */
  const account = (person: string | null) => {
    now.person = person;
    kept.follow();
    clear('account');
    news();
  };
  /** The page only hears that it must clear itself, and later ask again. */
  const lock = (isLocked: boolean) => {
    now.isOpen = !isLocked;
    if (isLocked) clear();
    else news();
  };
  return { now, calls, open, account, lock, kept, change: () => news() };
}

/** What the app has, also while it is locked. */
async function readOpen({ now, kept }: ReturnType<typeof anApp>) {
  const was = now.isOpen;
  now.isOpen = true;
  try {
    return await kept.read(PROJECT, CHAT);
  } finally {
    now.isOpen = was;
  }
}

test('switch to another app and back: also the letters of the last moment are there', async () => {
  const app = anApp();
  // It would send the text only in a minute, so the app has to ask for it.
  const { drafts, leave } = app.open(60_000);
  drafts.show(CHAT);
  await wait(5);
  drafts.write(CHAT, 'Can you find the rec');
  expect(app.calls.some(({ name }) => name === 'chat.keepUnsent')).toBe(false);
  expect(await leave()).toBe(true);
  const back = app.open();
  back.drafts.show(CHAT);
  await wait(10);
  expect(back.drafts.of(CHAT).text).toBe('Can you find the rec');
});

test('change the planner with a half-written message: it is there again', async () => {
  const app = anApp();
  const { drafts, leave } = app.open(60_000);
  drafts.show();
  drafts.write('', 'Half a mess');
  // The app has not even answered what was there before.
  expect(await leave()).toBe(true);
  const back = app.open();
  back.drafts.show();
  await wait(10);
  expect(back.drafts.of().text).toBe('Half a mess');
});

test('what somebody types before the older text has come stays below it', async () => {
  const app = anApp();
  const { whose } = await app.kept.read(PROJECT, CHAT);
  await app.kept.keep(whose, PROJECT, CHAT, 'From yesterday');
  const { drafts } = app.open();
  drafts.show(CHAT);
  drafts.write(CHAT, 'And now');
  await wait(30);
  expect(drafts.of(CHAT).text).toBe('From yesterday\n\nAnd now');
  expect((await app.kept.read(PROJECT, CHAT)).text).toBe(
    'From yesterday\n\nAnd now'
  );
});

test('while typing, the app gets the newest text, and less often than keys are pressed', async () => {
  const app = anApp();
  const { drafts } = app.open(20);
  drafts.show(CHAT);
  await wait(5);
  for (const text of ['A', 'Ab', 'Abc', 'Abcd']) drafts.write(CHAT, text);
  await wait(60);
  expect(
    app.calls
      .filter(({ name }) => name === 'chat.keepUnsent')
      .map(({ text }) => text)
  ).toEqual(['Abcd']);
});

test('while a question is on its way the field is empty, but the app has the words', async () => {
  const app = anApp();
  const { drafts } = app.open();
  drafts.show(CHAT);
  drafts.write(CHAT, 'And the rolls?');
  drafts.hold(CHAT, 'And the rolls?');
  drafts.write(CHAT, 'And the cake');
  await wait(20);
  expect(drafts.of(CHAT).text).toBe('And the cake');
  const words = async () => (await app.kept.read(PROJECT, CHAT)).text;
  expect(await words()).toBe('And the rolls?\n\nAnd the cake');
  drafts.release(CHAT);
  await wait(20);
  expect(await words()).toBe('And the cake');
});

test('a refused question goes back into the field, above what was typed since', async () => {
  const app = anApp();
  const { drafts } = app.open();
  drafts.show(CHAT);
  drafts.hold(CHAT, 'And the rolls?');
  drafts.putBack(CHAT, 'And the rolls?');
  expect(drafts.of(CHAT).text).toBe('And the rolls?');
  drafts.hold(CHAT, 'And the rolls?');
  drafts.write(CHAT, 'And the cake');
  drafts.putBack(CHAT, 'And the rolls?');
  expect(drafts.of(CHAT).text).toBe('And the rolls?\n\nAnd the cake');
});

test('signing out takes the text out of the page and the app, and no other account ever sees it', async () => {
  const app = anApp();
  app.now.person = 'anna';
  const { drafts } = app.open(60_000);
  drafts.show(CHAT);
  await wait(5);
  drafts.write(CHAT, 'Of Anna');
  for (const person of [null, 'binh', 'anna']) {
    app.account(person);
    await wait(20);
    expect(drafts.of(CHAT).text).toBe('');
    expect((await app.kept.read(PROJECT, CHAT)).text).toBe('');
  }
});

test('signing in keeps the text of nobody for nobody', async () => {
  const app = anApp();
  const { drafts } = app.open(60_000);
  drafts.show(CHAT);
  await wait(5);
  drafts.write(CHAT, 'Without an account');
  app.account('anna');
  await wait(20);
  expect(drafts.of(CHAT).text).toBe('');
  app.account(null);
  await wait(20);
  expect(drafts.of(CHAT).text).toBe('Without an account');
});

test('at the lock the text leaves the page, and after unlocking it is there again', async () => {
  const app = anApp();
  const { drafts } = app.open();
  drafts.show(CHAT);
  drafts.write(CHAT, 'Behind the lock');
  await wait(20);
  app.lock(true);
  expect(JSON.stringify(drafts.of(CHAT))).not.toContain('Behind');
  await wait(40);
  expect(JSON.stringify(drafts.of(CHAT))).not.toContain('Behind');
  app.lock(false);
  await wait(5);
  expect(drafts.of(CHAT)).toMatchObject({
    text: 'Behind the lock',
    isUnsaved: false,
  });
});

test('letters that the app has not got before the lock are not shown, and none is lost or doubled', async () => {
  const app = anApp();
  const { drafts } = app.open(20);
  drafts.show(CHAT);
  await wait(5);
  drafts.write(CHAT, 'Hel');
  await wait(40);
  drafts.write(CHAT, 'Hello');
  app.lock(true);
  await wait(40);
  expect(drafts.of(CHAT).text).toBe('');
  expect((await readOpen(app)).text).toBe('Hel');
  app.lock(false);
  // Typed before the app has answered again.
  drafts.write(CHAT, 'there');
  await wait(60);
  expect(drafts.of(CHAT).text).toBe('Hello\n\nthere');
  expect((await app.kept.read(PROJECT, CHAT)).text).toBe('Hello\n\nthere');
});

test('a text that somebody has just emptied stays empty over a lock', async () => {
  const app = anApp();
  const { drafts } = app.open(20);
  drafts.show(CHAT);
  await wait(5);
  drafts.write(CHAT, 'Not this');
  await wait(40);
  drafts.write(CHAT, '');
  app.lock(true);
  await wait(10);
  app.lock(false);
  await wait(60);
  expect(drafts.of(CHAT).text).toBe('');
  expect((await app.kept.read(PROJECT, CHAT)).text).toBe('');
});

test('whoever signs out while the app is locked leaves nothing for the next one', async () => {
  const app = anApp();
  app.now.person = 'anna';
  const { drafts } = app.open(60_000);
  drafts.show(CHAT);
  await wait(5);
  drafts.write(CHAT, 'Of Anna');
  app.lock(true);
  app.account('binh');
  await wait(20);
  app.lock(false);
  await wait(40);
  expect(drafts.of(CHAT).text).toBe('');
  expect((await app.kept.read(PROJECT, CHAT)).text).toBe('');
});

test('a question on its way over a lock is not doubled, and what stood below it comes back', async () => {
  const app = anApp();
  const { drafts } = app.open();
  drafts.show(CHAT);
  drafts.hold(CHAT, 'And the rolls?');
  drafts.write(CHAT, 'And the cake');
  await wait(20);
  app.lock(true);
  expect(drafts.of(CHAT).text).toBe('');
  app.lock(false);
  await wait(20);
  expect(drafts.of(CHAT).text).toBe('And the cake');
  // Refused, but only after the next lock.
  app.lock(true);
  drafts.putBack(CHAT, 'And the rolls?');
  app.lock(false);
  await wait(40);
  expect(drafts.of(CHAT).text).toBe('And the rolls?\n\nAnd the cake');
});

test('when the app does not take a text, it stays in the field, the person sees it, and the page stays', async () => {
  const app = anApp();
  const { drafts, leave } = app.open();
  drafts.show(CHAT);
  await wait(5);
  app.now.fails = true;
  drafts.write(CHAT, 'Precious');
  await wait(20);
  expect(drafts.of(CHAT)).toMatchObject({ text: 'Precious', isUnsaved: true });
  expect(await leave()).toBe(false);
  // It tries again by itself.
  app.now.fails = false;
  await wait(40);
  expect(drafts.of(CHAT)).toMatchObject({ text: 'Precious', isUnsaved: false });
  expect(await leave()).toBe(true);
});

test('a text typed while the app gets locked is kept after unlocking', async () => {
  const app = anApp();
  const { drafts } = app.open();
  drafts.show(CHAT);
  await wait(5);
  app.now.isOpen = false;
  drafts.write(CHAT, 'Just before the lock');
  await wait(20);
  app.now.isOpen = true;
  await wait(40);
  expect((await app.kept.read(PROJECT, CHAT)).text).toBe(
    'Just before the lock'
  );
});

test('search and rename reset before a new draft can be read', async () => {
  const app = anApp();
  app.now.person = 'anna';
  const page = app.open();
  page.drafts.show();
  await wait(5);
  const before = page.drafts.person();
  const next = Promise.withResolvers<void>();
  page.delayRead(next.promise);
  app.account('binh');
  expect(page.drafts.person()).toBeGreaterThan(before);
  next.resolve();
  await wait(5);
});

test('a plain pages:change leaves the field alone while typing', async () => {
  const app = anApp();
  const { drafts, leave } = app.open(60_000);
  drafts.show(CHAT);
  await wait(5);
  drafts.write(CHAT, 'Half a message');
  const before = drafts.of(CHAT);
  const seen: string[] = [];
  const stop = drafts.subscribe(() => seen.push(drafts.of(CHAT).text));
  app.change();
  expect(drafts.of(CHAT)).toBe(before);
  drafts.write(CHAT, 'Half a new message');
  await wait(5);
  stop();
  expect(seen).toEqual(['Half a new message']);
  expect(await leave()).toBe(true);
  expect((await app.kept.read(PROJECT, CHAT)).text).toBe('Half a new message');
});

test('a delayed first read cannot join unowned typing to another account', async () => {
  const app = anApp();
  app.now.person = 'binh';
  const { whose } = await app.kept.read(PROJECT, CHAT);
  await app.kept.keep(whose, PROJECT, CHAT, 'Binh alone');
  app.now.person = 'anna';
  const page = app.open(60_000);
  const first = Promise.withResolvers<void>();
  page.delayRead(first.promise);
  page.drafts.show(CHAT);
  page.drafts.write(CHAT, 'Anna alone');
  await wait(0);
  app.account('binh');
  await wait(10);
  expect(page.drafts.of(CHAT).text).toBe('Binh alone');
  first.resolve();
  await wait(10);
  expect(page.drafts.of(CHAT).text).toBe('Binh alone');
  expect(await page.leave()).toBe(true);
  expect((await app.kept.read(PROJECT, CHAT)).text).toBe('Binh alone');
  expect(app.calls.some(({ text }) => text?.includes('Anna'))).toBe(false);
});

test('retry after a failed first read cannot adopt the previous typing', async () => {
  const app = anApp();
  app.now.person = 'anna';
  app.now.fails = true;
  const { drafts, leave } = app.open(60_000);
  drafts.show();
  drafts.write('', 'Anna alone');
  await wait(0);
  app.now.fails = false;
  app.account('binh');
  await wait(20);
  expect(drafts.of().text).toBe('');
  expect(await leave()).toBe(true);
  expect((await app.kept.read(PROJECT, null)).text).toBe('');
});

test('late refusal and release cannot affect a new identical question', async () => {
  const app = anApp();
  app.now.person = 'anna';
  const { drafts, leave } = app.open(60_000);
  drafts.show();
  await wait(5);
  const before = drafts.person();
  drafts.hold('', 'Same', before);
  app.account('binh');
  await wait(20);
  drafts.hold('', 'Same');
  drafts.write('', 'Below');
  drafts.putBack('', 'Same', before);
  drafts.release('', before);
  drafts.hold(CHAT, 'Private', before);
  expect(drafts.of().text).toBe('Below');
  expect(await leave()).toBe(true);
  expect((await app.kept.read(PROJECT, null)).text).toBe('Same\n\nBelow');
  expect((await app.kept.read(PROJECT, CHAT)).text).toBe('');
});

test('a negative save receipt keeps a held question and edit pending through close', async () => {
  const app = anApp();
  const { drafts, leave } = app.open(1000);
  drafts.show(CHAT);
  await wait(5);
  app.now.refused = true;
  drafts.hold(CHAT, 'Still pending');
  drafts.write(CHAT, 'Next');
  expect(await leave()).toBe(false);
  expect(drafts.of(CHAT)).toMatchObject({ text: 'Next', isUnsaved: true });
  app.now.refused = false;
  expect(await leave()).toBe(true);
  const reopened = app.open();
  reopened.drafts.show(CHAT);
  await wait(5);
  expect(reopened.drafts.of(CHAT).text).toBe('Still pending\n\nNext');
  expect(
    app.calls.every(
      ({ name }) => name === 'chat.unsent' || name === 'chat.keepUnsent'
    )
  ).toBe(true);
});
