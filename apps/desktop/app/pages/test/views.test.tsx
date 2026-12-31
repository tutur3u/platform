import { expect, test } from 'bun:test';
import { Suspense } from 'react';
import { renderToString } from 'react-dom/server';
import type { AppPage } from '../src/ui/app/pages';
import {
  atMost,
  beforeFirstFrame,
  loadOthers,
  loadView,
  viewOf,
} from '../src/ui/app/views';

/** Made-up pages, and which of them were asked for. */
function madeUp(...apps: AppPage['app'][]) {
  const asked: string[] = [];
  const pages = apps.map((app): AppPage => ({
    app,
    page: async () => {
      asked.push(app);
      return () => <h1>{app}</h1>;
    },
    column: async () => () => <nav>{app}</nav>,
  }));
  return { asked, pages };
}
/** Only the first frame, with nothing that comes later. */
function firstFrame(entry: AppPage) {
  const { Page, Column } = viewOf(entry);
  return renderToString(
    <Suspense fallback="empty">
      {Column && <Column compact={false} onOpened={() => {}} />}
      <Page />
    </Suspense>
  );
}

test('the first frame has the page and its column once they are loaded', async () => {
  const { pages } = madeUp('docs', 'cms');
  const [docs, cms] = pages as [AppPage, AppPage];
  await loadView('docs', pages);
  expect(firstFrame(docs)).toContain('<nav>docs</nav><h1>docs</h1>');
  expect(firstFrame(docs)).not.toContain('empty');
  expect(firstFrame(cms)).toContain('empty');
});

test('a page that is drawn already is not replaced by one that loads later', async () => {
  const { pages } = madeUp('notes');
  const [notes] = pages as [AppPage];
  const loading = loadView('notes', pages);
  const drawn = viewOf(notes);
  await loading;
  expect(viewOf(notes)).toBe(drawn);
});

test('only what may share the document is loaded beside the open page', async () => {
  const shared = madeUp('notes', 'docs', 'chat', 'cms', 'tools', 'contacts');
  await loadOthers('#/chat', shared.pages);
  expect(shared.asked.sort()).toEqual(['chat', 'tools']);
  for (const open of ['#/docs', '#/notes', '#/contacts']) {
    const apart = madeUp('notes', 'docs', 'chat', 'cms', 'contacts');
    await loadOthers(open, apart.pages);
    expect(apart.asked).toEqual([]);
  }
});

test('neither a page that fails nor one that never comes stops the app', async () => {
  const begun = performance.now();
  await atMost(5_000, Promise.reject(new Error('No page')));
  expect(performance.now() - begun).toBeLessThan(1_000);
  await atMost(20, new Promise(() => {}));
  expect(performance.now() - begun).toBeLessThan(1_000);
});

test('the first frame waits for the page, and for the font that the look names', async () => {
  const before = {
    document: globalThis.document,
    getComputedStyle: globalThis.getComputedStyle,
  };
  let font = 'of the system';
  const loaded: string[] = [];
  Object.assign(globalThis, {
    document: {
      body: {},
      fonts: { load: async (name: string) => void loaded.push(name) },
    },
    getComputedStyle: () => ({ fontFamily: font }),
  });
  try {
    const { pages } = madeUp('docs');
    await beforeFirstFrame(
      'docs',
      async () => {
        await Promise.resolve();
        font = 'of the look';
      },
      pages
    );
    expect(loaded).toEqual(['1em of the look']);
    expect(firstFrame(pages[0] as AppPage)).toContain('<h1>docs</h1>');
  } finally {
    Object.assign(globalThis, before);
  }
});
