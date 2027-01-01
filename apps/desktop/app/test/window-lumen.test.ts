import assert from 'node:assert/strict';
import test from 'node:test';
import type { Lumen } from '../src/main/covers.ts';
import { type FakeContents, seen, WebContentsView } from './fake-electron.ts';
import { at, launch, openWindow, real, tick } from './window-help.ts';

/** Lumen without its engine: it notes what the window asks of it. */
class FakeLumen {
  view: WebContentsView | null = null;
  state: Lumen['state'] = 'closed';
  error = null;
  busy = false;
  opened = 0;
  asked = 0;
  focused = 0;
  stays = false;
  colour = '';
  shown = false;
  setShown(isShown: boolean) {
    this.shown = isShown;
  }
  async open() {
    this.opened += 1;
    this.state = 'starting';
    this.view ??= new WebContentsView({
      webPreferences: { partition: 'lumen' },
    });
  }
  async mayClose() {
    this.asked += 1;
    await null;
    return !this.stays;
  }
  async close() {
    this.view = null;
    this.state = 'closed';
  }
  focus() {
    this.focused += 1;
  }
  setColour(colour: string) {
    this.colour = colour;
  }
}

async function withLumen(
  t: test.TestContext,
  person: string | null = 'anna',
  link: string | null = person && at('/personal')
) {
  const lumen = new FakeLumen();
  const opened = await openWindow(
    t,
    link,
    undefined,
    person,
    undefined,
    lumen as unknown as Lumen
  );
  /** Whether Lumen is what the person sees. */
  const inFront = () =>
    lumen.view !== null &&
    opened.stage().children.at(-1) === (lumen.view as object);
  const held = () =>
    opened.stage().children.some((child) => child === (lumen.view as object));
  return { ...opened, lumen, inFront, held };
}

test('Lumen opens without an account and asks the website for nothing', async (t) => {
  const { app, front, held, inFront, lumen, marked, press, web } =
    await withLumen(t, null);
  await tick();
  assert.equal(lumen.opened, 0);
  press('lumen');
  await tick();
  assert.ok(inFront());
  assert.equal(lumen.opened, 1);
  assert.ok(lumen.focused > 0);
  assert.notEqual(lumen.colour, '');
  assert.equal(marked().active, 'lumen');
  assert.equal(marked().waiting, true);
  lumen.state = 'open';
  app.coverChanged();
  assert.equal(marked().waiting, false);
  // Beside the bar, over the whole rest of the window.
  assert.deepEqual(lumen.view?.bounds, {
    x: 256,
    y: 0,
    width: 1024,
    height: 860,
  });
  press('calendar');
  await tick();
  assert.equal(front(), 'this mac');
  assert.equal(held(), false);
  assert.equal(marked().active, 'calendar');
  assert.equal(web().length, 0);
});

test('an app without Lumen has no way to it', async (t) => {
  const { front, page, press } = await openWindow(t);
  press('lumen');
  await tick();
  assert.equal(front(), page(0));
  // There the address is an ordinary page of the website.
  page(0).click(at('/desktop/lab'));
  assert.equal(page(0).url, at('/desktop/lab'));
});

test('no web page comes in front of Lumen, or acts as if it were there', async (t) => {
  const { app, inFront, marked, page, press } = await withLumen(t);
  press('drive');
  await tick();
  press('lumen');
  await tick();
  assert.equal(page(0).visible, false);
  // The page that was still loading arrives now.
  const focused = page(1).focused;
  await page(1).draw();
  await tick();
  assert.ok(inFront());
  assert.equal(marked().active, 'lumen');
  assert.equal(page(1).focused, focused);
  for (const contents of [page(0), page(1)]) {
    assert.equal(app.isWanted(real(contents)), false);
    assert.equal(
      (await Promise.race([app.inFront(real(contents)), tick()])) || false,
      false
    );
  }
});

test('the window says whether the person has Lumen in front', async (t) => {
  const { app, press } = await withLumen(t);
  assert.equal(app.lumenInFront(), false);
  press('lumen');
  await tick();
  assert.equal(app.lumenInFront(), true);
  Object.assign(app.window, { minimized: true });
  assert.equal(app.lumenInFront(), false);
  Object.assign(app.window, { minimized: false });
  assert.equal(app.lumenInFront(), true);
  // At once, though Lumen stays visible until the next page has drawn.
  press('drive');
  assert.equal(app.lumenInFront(), false);
  press('lumen');
  assert.equal(app.lumenInFront(), true);
});

test('Lumen that starts out of sight stays there until the click', async (t) => {
  const { front, inFront, held, lumen, page, press } = await withLumen(t);
  await lumen.open();
  await tick();
  assert.equal(front(), page(0));
  assert.equal(held(), false);
  assert.equal(lumen.focused, 0);
  assert.equal(lumen.shown, false);
  press('lumen');
  await tick();
  assert.ok(inFront());
  assert.equal(lumen.shown, true);
  press('drive');
  await page(1).draw();
  await tick();
  assert.equal(held(), false);
  assert.equal(lumen.shown, false);
  press('lumen');
  await tick();
  assert.equal(lumen.shown, true);
});

test('the page behind Lumen is there again, as it was', async (t) => {
  const { app, front, held, inFront, page, press, web } = await withLumen(t);
  for (const leave of [() => press('platform'), () => app.back()]) {
    press('lumen');
    await tick();
    assert.ok(inFront());
    leave();
    await tick();
    await page(0).draw();
    await tick();
    assert.equal(front(), page(0));
    assert.equal(held(), false);
    assert.equal(page(0).visible, true);
    assert.equal(app.isWanted(real(page(0))), true);
  }
  assert.equal(web().length, 1);
  assert.equal(page(0).history.length, 1);
});

test('This Mac and back to Lumen', async (t) => {
  const { front, held, inFront, press } = await withLumen(t);
  press('lumen');
  await tick();
  press('mac');
  await tick();
  assert.equal(front(), 'this mac');
  assert.equal(held(), false);
  press('lumen');
  await tick();
  assert.ok(inFront());
  press('mac');
  await tick();
  assert.equal(front(), 'this mac');
});

test('only the page in front opens Lumen with its link', async (t) => {
  const { inFront, lumen, page, press } = await withLumen(t);
  page(0).click(launch('/drive/personal'));
  await tick();
  await page(1).draw();
  page(0).click(at('/desktop/lab'));
  await tick();
  assert.equal(lumen.opened, 0);
  assert.equal(page(0).url, at('/personal'));
  // Whatever the link carries stays outside.
  page(1).click(at('/desktop/lab?open=file:///etc#token=x'));
  await tick();
  assert.ok(inFront());
  assert.equal(lumen.opened, 1);
  assert.equal(page(1).url, launch('/drive/personal'));
  press('drive');
  await tick();
  page(1).click('https://evil.example/desktop/lab');
  assert.equal(lumen.opened, 1);
});

test('a foreign frame cannot open Lumen in a new window', async (t) => {
  const { inFront, lumen, page } = await withLumen(t);
  const open = page(0).newWindow as unknown as (asked: object) => object;
  const from = (url: string) =>
    open({ url: at('/desktop/lab'), referrer: { url } });
  assert.deepEqual(from('https://evil.example/'), { action: 'deny' });
  // One that hides where it is counts as foreign too.
  from('');
  await tick();
  assert.equal(lumen.opened, 0);
  from(at('/personal'));
  await tick();
  assert.equal(lumen.opened, 1);
  assert.ok(inFront());
});

test('the window asks Lumen before it closes, and only once', async (t) => {
  const { app, inFront, lumen, page, press } = await withLumen(t);
  press('lumen');
  await tick();
  lumen.stays = true;
  app.window.close();
  app.window.close();
  await tick();
  assert.equal(lumen.asked, 1);
  assert.equal(app.window.isDestroyed(), false);
  assert.ok(inFront());
  assert.equal(page(0).destroyed, false);
  lumen.stays = false;
  app.window.close();
  await tick();
  await tick();
  assert.equal(lumen.asked, 2);
  assert.equal(app.window.isDestroyed(), true);
});

test('a page with unsaved text behind Lumen is asked too, and comes back', async (t) => {
  const { app, front, held, page, press } = await withLumen(t);
  press('lumen');
  await tick();
  page(0).unsaved = true;
  seen.answer = 0;
  app.window.close();
  await tick();
  await tick();
  assert.equal(seen.questions, 1);
  assert.equal(app.window.isDestroyed(), false);
  assert.equal(front(), page(0) as FakeContents);
  assert.equal(held(), false);
});

test('a fault in Lumen does not keep the window open', async (t) => {
  const { app, lumen } = await withLumen(t);
  lumen.mayClose = async () => {
    throw new Error('stopped');
  };
  app.window.close();
  await tick();
  await tick();
  assert.equal(app.window.isDestroyed(), true);
});
