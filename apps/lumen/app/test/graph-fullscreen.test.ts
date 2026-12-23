import { afterEach, expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import { coverBehind } from '../src/ui/graph-fullscreen';

const before = Object.getOwnPropertyDescriptor(globalThis, 'getComputedStyle');
afterEach(() => { if (before) Object.defineProperty(globalThis, 'getComputedStyle', before); else Reflect.deleteProperty(globalThis, 'getComputedStyle'); });

test('full screen switches off what it covers, the sidebar and its edge included, and gives it back', () => {
  Object.defineProperty(globalThis, 'getComputedStyle', { configurable: true, value: (item: Element) => ({ zIndex: item.getAttribute('data-layer') ?? 'auto' }) });
  const { document } = parseHTML(`<html><body><div id="root">
    <div id="shell"><aside id="sidebar" data-layer="40"><nav></nav><div data-layer="50"></div></aside><main><section id="page"></section><p id="beside"></p></main><div id="chat" data-layer="40"></div><div id="given" inert></div></div>
    <div id="messages" data-layer="100"></div><div id="wrapper"><div data-layer="90"></div></div></div></body></html>`);
  const off = () => [...document.querySelectorAll('[inert]')].map((item) => item.id);
  const uncover = coverBehind(document.getElementById('page')!);
  // Messages and what is open in front stay in use.
  expect(off()).toEqual(['sidebar', 'beside', 'chat', 'given']);
  uncover();
  expect(off()).toEqual(['given']);
});
