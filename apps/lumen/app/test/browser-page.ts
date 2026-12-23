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
  for (const name of ['HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLButtonElement', 'HTMLFormElement', 'HTMLIFrameElement', 'Element', 'Node', 'SVGElement', 'DocumentFragment', 'MutationObserver']) {
    browser[name] = (page as unknown as Record<string, unknown>)[name] ?? class {};
  }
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
