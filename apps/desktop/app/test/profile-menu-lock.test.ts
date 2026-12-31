import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { type FakeContents, seen, View } from './fake-electron.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
const { cardPlace, openProfileMenu } =
  await import('../src/main/profile/menu-view.ts');

/** Takes the keyboard from its pages while it hides, and may not change then. */
class Stage extends View {
  page: FakeContents | undefined;
  readonly removed: View[] = [];
  #isHiding = false;
  override setVisible(visible: boolean) {
    this.#isHiding = !visible;
    if (!visible) this.page?.emit('blur');
    this.#isHiding = false;
    super.setVisible(visible);
  }
  override removeChildView(view: View) {
    assert.equal(this.#isHiding, false, 'a view leaves while the stage hides');
    this.removed.push(view);
    super.removeChildView(view);
  }
}

function open() {
  const stage = new Stage();
  const closed: boolean[] = [];
  const chosen: string[] = [];
  const menu = openProfileMenu({
    stage: stage as never,
    size: { width: 1_200, height: 800 },
    row: { x: 0, y: 700, width: 200, height: 40 },
    beside: 200,
    language: 'en',
    has: { news: true, settings: true },
    profile: { name: 'Anna', email: '', picture: '', unread: null },
    now: () => ({ hasNews: false, isOffline: false }),
    choose: (choice) => void chosen.push(choice),
    closed: (byHand) => void closed.push(byHand),
  });
  const page = seen.contents.at(-1);
  assert.ok(page);
  stage.page = page;
  page.emit('dom-ready');
  assert.equal(stage.children.length, 1);
  return { chosen, closed, menu, page, stage };
}

test('hiding the stage blocks menu choices before detaching the view', async () => {
  const { chosen, closed, page, stage } = open();
  stage.setVisible(false);
  assert.equal(stage.children.length, 1);
  const event = { senderFrame: page.mainFrame };
  page.ipc.emit('profile:choose', event, 'signOut');
  assert.deepEqual(chosen, []);
  await new Promise(setImmediate);
  assert.equal(stage.children.length, 0);
  assert.equal(page.destroyed, true);
  assert.deepEqual(closed, [false]);
});

test('an explicit close after blur detaches the menu exactly once', async () => {
  const { closed, menu, page, stage } = open();
  const view = stage.children[0];
  stage.setVisible(false);
  assert.equal(stage.removed.length, 0);
  menu.close();
  assert.equal(stage.removed.length, 1);
  assert.equal(stage.removed[0], view);
  assert.equal(stage.children.length, 0);
  assert.equal(page.destroyed, true);
  await new Promise(setImmediate);
  assert.equal(stage.removed.length, 1);
  assert.equal(stage.removed[0], view);
  assert.deepEqual(closed, [false]);
});

test('the menu is whole in every window, and leaves the sidebar free if it can', () => {
  const row = { x: 12, y: 700, width: 200, height: 38 };
  const left = (width: number, beside: number) =>
    cardPlace({ width, height: 750 }, row, beside).left;
  // Folded, open, and as wide as it can be.
  assert.equal(left(1200, 56), 64);
  assert.equal(left(1200, 256), 264);
  assert.equal(left(1200, 420), 428);
  // Its 290 and the edge of 8 still fit exactly, and then no longer.
  assert.equal(left(562, 256), 264);
  assert.equal(left(561, 256), 263);
  assert.equal(left(480, 256), 182);
  // Not even the menu alone fits, so it begins at the edge and is cut there.
  assert.equal(left(280, 256), 8);
  const bottom = (height: number) =>
    cardPlace({ width: 900, height }, row, 56).bottom;
  assert.equal(bottom(750), 12);
  assert.equal(bottom(738), 8);
});
