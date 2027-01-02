import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { signInForms } from '../sign-in';

const { en = '' } = await signInForms();
const KEEPER = new URL('../../src/preload/native-login.cts', import.meta.url);
const code = new Bun.Transpiler({ loader: 'ts' })
  .transformSync(readFileSync(KEEPER, 'utf8'))
  .replace(/^import .*\n/, '');

/** The form with its real keeper. Only the press and the app are made up. */
function open() {
  const { document } = parseHTML(en);
  const sent: unknown[][] = [];
  const invoked: unknown[][] = [];
  const ipcRenderer = {
    on() {},
    send: (...given: unknown[]) => void sent.push(given),
    invoke: async (...given: unknown[]) => {
      invoked.push(given);
      return { step: 'refused' };
    },
  };
  const box = { x: 0, y: 0, width: 400, height: 500, bottom: 90 };
  for (const part of document.querySelectorAll('main, h1'))
    Object.assign(part, { getBoundingClientRect: () => box });
  for (const field of document.querySelectorAll('input'))
    Object.assign(field, { focus() {} });
  const listeners = new Map<string, (event: unknown) => void>();
  const names = ['ipcRenderer', 'document', 'addEventListener'];
  new Function(...names, 'ResizeObserver', 'getComputedStyle', code)(
    ipcRenderer,
    document,
    (name: string, run: (event: unknown) => void) => listeners.set(name, run),
    class {
      observe() {}
    },
    () => ({ fontSize: '16px' })
  );
  listeners.get('DOMContentLoaded')?.({});
  const part = (id: string) =>
    document.querySelector(`#${id}`) as HTMLInputElement;
  /** `isTrusted` is true only for what a person does, never for a script. */
  const happens = (id: string, type: string, isTrusted: boolean) => {
    const event = new (document.defaultView as typeof globalThis).Event(type, {
      cancelable: true,
    });
    Object.defineProperty(event, 'isTrusted', { value: isTrusted });
    part(id).dispatchEvent(event);
  };
  const key = (isTrusted: boolean) =>
    listeners.get('keydown')?.({ isTrusted, key: 'Escape' });
  return { happens, invoked, key, part, sent };
}

test('a form sent by a script sends nothing and keeps what was typed', () => {
  const { happens, invoked, part } = open();
  part('email').value = 'person';
  part('secret').value = 'made up';
  happens('primary', 'submit', false);
  happens('factor', 'submit', false);
  expect(invoked).toEqual([]);
  expect(part('secret').value).toBe('made up');
});

test('a press sends once, and the password leaves its field', () => {
  const { happens, invoked, part } = open();
  part('email').value = 'person';
  part('secret').value = 'made up';
  happens('primary', 'submit', true);
  expect(part('secret').value).toBe('');
  happens('primary', 'submit', true);
  expect(invoked).toEqual([
    [
      'native-login:submit',
      'primary',
      { identifier: 'person', password: 'made up' },
    ],
  ]);
});

test('no button and no key works for a script', () => {
  const { happens, key, sent } = open();
  const buttons = ['cancel', 'website', 'forgot', 'change'];
  sent.length = 0;
  for (const id of buttons) happens(id, 'click', false);
  key(false);
  expect(sent).toEqual([]);
  for (const id of buttons) happens(id, 'click', true);
  key(true);
  expect(sent.map(([name]) => name)).toEqual(
    [...buttons, 'cancel'].map((id) => `native-login:${id}`)
  );
});
