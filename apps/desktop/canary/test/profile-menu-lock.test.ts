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
const { openProfileMenu } = await import('../src/main/profile/menu-view.ts');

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
    language: 'en',
    has: { news: true, settings: true },
    profile: { name: 'Anna', email: '', picture: '', unread: null },
    now: () => ({
      library: '',
      isHere: false,
      isFolded: false,
      mode: 'system',
    }),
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
