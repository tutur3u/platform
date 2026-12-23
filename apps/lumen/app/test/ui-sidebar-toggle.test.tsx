import { afterEach, beforeEach, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { ShellSidebar } from '../src/ui/components/shell-sidebar';
import { I18nProvider } from '../src/ui/i18n';
import { persistSidebarLayout, setSidebarLayout, sidebarForDrag, sidebarForKey, toggleSidebar } from '../src/ui/lib/sidebar-layout';

const original = { localStorage: globalThis.localStorage, document: globalThis.document, navigator: globalThis.navigator };
const store = new Map<string, string>();
const saved = () => JSON.parse(store.get('lumen.sidebar')!);
const open = { mode: 'expanded', width: 300 } as const;
const closed = { mode: 'collapsed', width: 300 } as const;

beforeEach(() => {
  Object.assign(globalThis, {
    localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) },
    document: { documentElement: {} },
  });
  setSidebarLayout({ mode: 'collapsed', width: 300 });
  setSidebarLayout(open);
});
afterEach(() => {
  Object.assign(globalThis, { localStorage: original.localStorage, document: original.document });
  Object.defineProperty(globalThis, 'navigator', { value: original.navigator, configurable: true, writable: true });
});

test('a double click on the edge, the shortcut, a drag and the edge\'s keys save the same state', () => {
  // A double click on the edge and the shortcut both call toggleSidebar.
  toggleSidebar();
  expect(saved()).toEqual(closed);
  toggleSidebar();
  expect(saved()).toEqual(open);

  setSidebarLayout(sidebarForDrag(open, -200), false);
  expect(saved()).toEqual(open);
  persistSidebarLayout();
  expect(saved()).toEqual(closed);
  toggleSidebar();
  expect(saved()).toEqual(open);

  setSidebarLayout(sidebarForKey(open, 'Enter', false)!);
  expect(saved()).toEqual(closed);
});

test('a second press goes back to the rail that opens on hover', () => {
  setSidebarLayout({ mode: 'hover' });
  toggleSidebar();
  expect(saved().mode).toBe('expanded');
  toggleSidebar();
  expect(saved().mode).toBe('hover');
  // Settings or a drag in between is the newer choice.
  setSidebarLayout({ mode: 'expanded' });
  toggleSidebar();
  expect(saved().mode).toBe('collapsed');
});

test('the edge alone collapses the sidebar and opens it again, and says how', () => {
  Object.defineProperty(globalThis, 'navigator', { value: { language: 'en', platform: 'MacIntel' }, configurable: true, writable: true });
  const draw = () => renderToStaticMarkup(<I18nProvider><ShellSidebar render={() => <nav />} peek={false} onPeekChange={() => {}} /></I18nProvider>);
  for (const [layout, title] of [[open, 'Collapse sidebar'], [closed, 'Expand sidebar']] as const) {
    setSidebarLayout(layout);
    const html = draw();
    expect(html).not.toContain('<button');
    expect(html).toContain('role="separator" tabindex="0"');
    expect(html).toContain('aria-keyshortcuts="Meta+B Control+B"');
    expect(html).toContain(`title="Resize sidebar · ${title} (⌘B)"`);
  }
});
