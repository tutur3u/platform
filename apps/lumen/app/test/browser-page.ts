import { afterAll, beforeAll, expect } from 'bun:test';
import { parseHTML } from 'linkedom';

const nothing = async () => Response.json({ error: 'not_found' }, { status: 404 });

/** A page without a browser for one test file. Load components inside the test, so they find it. */
export function browserPage(answer: (url: string, init?: RequestInit) => Promise<Response> = nothing) {
  const { window: page } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  class Observer { observe() {} unobserve() {} disconnect() {} }
  const browser: Record<string, unknown> = {
    window: page, document: page.document, ResizeObserver: Observer, IntersectionObserver: Observer,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    requestAnimationFrame: (run: () => void) => setTimeout(run, 1), cancelAnimationFrame: (id: number) => clearTimeout(id),
    fetch: answer,
  };
  for (const name of ['HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLButtonElement', 'HTMLFormElement', 'HTMLIFrameElement', 'Element', 'Node', 'SVGElement', 'MutationObserver']) {
    browser[name] = (page as unknown as Record<string, unknown>)[name] ?? class {};
  }
  // Lists to choose from make one with `new`, which this page does not offer.
  const { DocumentFragment } = page as unknown as { DocumentFragment: { prototype: object } };
  browser.DocumentFragment = Object.assign(function () { return page.document.createDocumentFragment(); }, { prototype: DocumentFragment.prototype });
  const before = new Map<string, PropertyDescriptor | undefined>();
  const language = Object.getOwnPropertyDescriptor(navigator, 'language');
  beforeAll(() => {
    for (const [name, value] of Object.entries(browser)) {
      before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    }
    Object.assign(page, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), getSelection: () => null, scrollTo() {},
      ResizeObserver: Observer, IntersectionObserver: Observer, getComputedStyle: browser.getComputedStyle });
    Object.defineProperty(navigator, 'language', { value: 'en', configurable: true });
  });
  afterAll(() => {
    for (const [name, found] of before) {
      if (found) Object.defineProperty(globalThis, name, found);
      else Reflect.deleteProperty(globalThis, name);
    }
    if (language) Object.defineProperty(navigator, 'language', language); else Reflect.deleteProperty(navigator, 'language');
  });
  return page;
}

export const rest = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));
export async function eventually(ready: () => boolean) {
  for (let tries = 0; tries < 400 && !ready(); tries++) await rest(25);
  expect(ready()).toBe(true);
}

/** Closes the small window and clears what one chat left in it. Every test file of a run shares that window. */
export async function clearWindow(chat: string) {
  const [{ closeBubble, setBubbleDraft }, { forgetErasedItems }, { forgetErasedWords }] = await Promise.all([
    import('../src/ui/bubble'), import('../src/ui/window-chat'), import('../src/ui/components/conversation-session'),
  ]);
  forgetErasedWords([chat]);
  forgetErasedItems({ stamp: '', records: [], chats: [chat] });
  setBubbleDraft('');
  closeBubble();
}
