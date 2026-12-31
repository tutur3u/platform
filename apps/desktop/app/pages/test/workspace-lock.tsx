import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import type { ComponentType } from 'react';
import type { Page, Read, Row, Source } from '../../src/shared/places/contract';

type View = ComponentType<{ source: Source }>;

export function checkLock(kind: string, load: () => Promise<View>) {
  test(kind + ' disappears on lock, sign-out and account change, even with a pending read', async () => {
    const { window, document } = parseHTML('<html><head></head><body><main></main></body></html>');
    const clears = new Set<(reason?: 'account') => void>();
    const changes = new Set<() => void>();
    const listen = <T,>(group: Set<T>) => (fn: T) => {
      group.add(fn);
      return () => group.delete(fn);
    };
    const actions: string[] = [];
    const globals = {
      window, document, HTMLElement: window.HTMLElement, DOMParser: window.DOMParser,
      CSSStyleSheet: class { replaceSync() {} },
      navigator: { language: 'en', onLine: true, userAgent: '' },
      tuturuuu: { onClear: listen(clears), onChange: listen(changes),
        call: async (name: string) => {
          actions.push(name);
          return { ok: false, why: 'failed' };
        } },
    };
    const before = new Map<string, PropertyDescriptor | undefined>();
    for (const [key, value] of Object.entries(globals)) {
      before.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    const outer = new QueryClient();
    let unmount = () => {};
    const wait = () => new Promise(resolve => setTimeout(resolve, 180));
    try {
      const { createRoot } = await import('react-dom/client');
      const { I18nProvider } = await import('../src/ui/i18n');
      const View = await load();
      const root = createRoot(document.querySelector('main') as never);
      unmount = () => root.unmount();
      const start = new Date().setHours(10, 0, 0, 0);
      function answer(title: string): Read<Page> {
        const row: Row = {
          id: 'fixture', kind, seen: 'first', inTrash: false, locked: {}, cannot: {},
          fields: { title, start, end: start + 3600000, location: '', colour: 'BLUE',
            at: start, text: 'Example', archived: false },
        };
        return { is: 'here', value: { rows: [row], next: null } };
      }
      let refresh = () => {};
      let pending: Promise<Read<Page>> | undefined;
      let waiting = 0;
      const source: Source = {
        place: { is: 'workspace', word: 'one', name: 'Example team' },
        state: async () => ({ is: 'read-only', why: 'not-yet' }),
        list: async (name) => {
          if (name === 'sync') return { is: 'closed', why: 'offline' };
          if (pending) waiting++;
          return pending ?? answer('Morning fixture');
        },
        read: async () => ({ is: 'gone' }),
        save: async () => { throw new Error('Unexpected save'); },
        onNews(run) { refresh = run; return () => { refresh = () => {}; }; },
        tryAgain: async () => {},
      };
      root.render(<QueryClientProvider client={outer}><I18nProvider>
        <View source={source} />
      </I18nProvider></QueryClientProvider>);
      const shown = () => document.body.textContent + Array.from(document.querySelectorAll('div'),
        node => node.shadowRoot?.innerHTML ?? '').join('');
      await wait();
      for (const reason of [undefined, 'account', 'account'] as const) {
        expect(shown()).toContain('Morning fixture');
        let finish = (_value: Read<Page>) => {};
        waiting = 0;
        pending = new Promise(resolve => { finish = resolve; });
        refresh();
        await wait();
        expect(waiting).toBeGreaterThan(0);
        for (const clear of [...clears]) clear(reason);
        await wait();
        expect(shown()).toBe('');
        finish(answer('Late fixture'));
        await wait();
        expect(shown()).toBe('');
        expect(outer.getQueryCache().getAll()).toEqual([]);
        pending = undefined;
        for (const change of [...changes]) change();
        await wait();
        expect(shown()).not.toContain('Late fixture');
      }
      const action = kind === 'event' ? 'at.calendar.website' : 'at.notes.website';
      expect(actions).not.toContain(action);
      const cases: Read<Page>[] = [
        answer('Visible fixture'),
        { is: 'here', value: { rows: [], next: null } },
        { is: 'closed', why: 'no-access' },
        { is: 'closed', why: 'failed' },
      ];
      for (const result of cases) {
        pending = Promise.resolve(result);
        refresh();
        await wait();
        const button = Array.from(document.querySelectorAll('button')).find(node =>
          ['Open on the website', 'Mở trên trang web'].includes(node.textContent ?? ''));
        expect(button).toBeDefined();
        actions.length = 0;
        button!.click();
        await wait();
        expect(actions).toEqual([action]);
      }
      if (kind === 'note') {
        const { workspaceSource } = await import('../src/ui/places/workspace-source');
        const sidebar: unknown[] = [];
        Object.assign(globals.tuturuuu, {
          side: {
            show: (list: unknown) => sidebar.push(list),
            onEvent: () => () => {},
            onAsk: () => () => {},
          },
        });
        for (const why of ['stopped', 'sign-in'] as const) {
          let stopped = true;
          const calls: string[] = [];
          const online = workspaceSource('notes', source.place, async name => {
            calls.push(name);
            if (name === 'at.notes.tryAgain') {
              stopped = false;
              return { ok: true, value: null };
            }
            return { ok: true, value: stopped ? { is: 'closed', why } : answer('Recovered') };
          });
          sidebar.length = 0;
          root.render(<QueryClientProvider client={outer}><I18nProvider>
            <View key={why} source={{ ...online, onNews: source.onNews }} />
          </I18nProvider></QueryClientProvider>);
          await wait();
          expect(sidebar.at(-1)).toMatchObject({ app: 'notes', message: { isFault: true } });
          const retry = document.querySelector('[data-page]')?.querySelector('button');
          expect(retry).toBeTruthy();
          expect(calls).toEqual(['at.notes.list']);
          retry!.click();
          await wait();
          expect(calls).toEqual(['at.notes.list', 'at.notes.tryAgain', 'at.notes.list']);
          expect(JSON.stringify(sidebar.at(-1))).toContain('Recovered');
        }
      }
    } finally {
      unmount();
      // Let React finish its queued work before restoring the window.
      await wait();
      outer.clear();
      for (const [name, descriptor] of before) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  }, 15000);
}
