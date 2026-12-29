import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { editor } from '../src/shared/home-editor.ts';
import type { Layout, LayoutSnapshot } from '../src/shared/home-layout.ts';

/** Only what the toolbar uses. The tiles have their own checks. */
class FakeElement {
  children: FakeElement[] = [];
  className = '';
  textContent = '';
  disabled = false;
  clientWidth = 1000;
  onclick: (() => void) | null = null;
  readonly attributes = new Map<string, string>();
  readonly classList = {
    add: (name: string) => void (this.className += ` ${name}`),
  };
  append(...added: FakeElement[]) {
    this.children.push(...added);
  }
  prepend(...added: FakeElement[]) {
    this.children.unshift(...added);
  }
  replaceChildren(...added: FakeElement[]) {
    this.children = added;
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  toggleAttribute(name: string, on: boolean) {
    if (on) this.attributes.set(name, '');
    else this.attributes.delete(name);
  }
}

/** Home with only the calendar, so that a reset adds the tasks. */
function edited() {
  const create = () => new FakeElement();
  Object.assign(globalThis, { document: { createElement: create } });
  const toolbar = create();
  const layout: Layout = [{ id: 'calendar', wide: false }];
  const host = { fails: false, writes: 0, notices: [] as string[] };
  let stored: LayoutSnapshot & { layout: Layout } = { layout, revision: '0' };
  editor(
    {
      language: 'en',
      labels: { calendar: 'Calendar', tasks: 'Tasks' },
      toolbar: toolbar as unknown as HTMLElement,
      grid: create() as unknown as HTMLElement,
      saved(message) {
        host.notices.push(message);
        return () => {};
      },
      async save(next) {
        if (host.fails) return null;
        stored = { layout: next, revision: String(++host.writes) };
        return stored;
      },
      read: async () => stored,
      show() {},
    },
    stored
  );
  const [actions, status] = toolbar.children;
  assert.ok(actions && status);
  const press = async (name: string) => {
    const found = actions.children.find((one) => one.textContent === name);
    assert.ok(found?.onclick, name);
    found.onclick();
    await tick();
  };
  return { host, press, status };
}

test('one notice says that a changed layout was saved', async () => {
  const { host, press, status } = edited();
  assert.equal(status.attributes.get('aria-live'), 'polite');
  await press('Edit Home');
  await press('Reset to default');
  assert.equal(host.writes, 1);
  assert.deepEqual(host.notices, []);
  await press('Done');
  assert.deepEqual(host.notices, ['Home layout saved']);
  assert.equal(status.textContent, '');
});

test('nothing is said when the layout is as it was before', async () => {
  const { host, press, status } = edited();
  await press('Edit Home');
  await press('Done');
  assert.equal(host.writes, 0);
  await press('Edit Home');
  await press('Reset to default');
  await press('Undo');
  await press('Done');
  assert.equal(host.writes, 2);
  assert.deepEqual(host.notices, []);
  assert.equal(status.textContent, '');
});

test('a failed save is never called saved, and stays readable', async () => {
  const { host, press, status } = edited();
  await press('Edit Home');
  await press('Reset to default');
  host.fails = true;
  await press('Undo');
  assert.match(status.textContent, /Could not save/);
  await press('Done');
  assert.deepEqual(host.notices, []);
  assert.match(status.textContent, /Could not save/);
  assert.equal(status.attributes.has('data-problem'), true);
  await press('Edit Home');
  assert.doesNotMatch(status.textContent, /Could not save/);
  assert.equal(status.attributes.has('data-problem'), false);
});
