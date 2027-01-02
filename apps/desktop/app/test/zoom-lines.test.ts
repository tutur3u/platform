import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { type TestContext } from 'node:test';
import { BarFold } from '../src/main/bar-fold.ts';
import { BAR_STYLE } from '../src/main/bar-style.ts';
import { withBoth } from './covers-help.ts';
import {
  type BaseWindow,
  type FakeContents,
  own,
  seen,
  session,
  type View,
} from './fake-electron.ts';
import { openWindow, sidebar, tick } from './window-help.ts';

const { createPagesView } = await import('../src/main/pages/view.ts');
const { createOwnCalls } = await import('../src/main/pages/own-calls.ts');

/** The view of the app's own pages as the app makes it, with nothing behind. */
function realPagesView() {
  const from = session.fromPartition;
  session.fromPartition = () => own;
  const pages = createPagesView({
    kind: 'apps',
    colour: '#ffffff',
    passing: false,
    bridge: {
      version: '0.0.0',
      engine: () => null,
      isOpen: () => true,
      maySend: () => true,
      mayLetOut: async () => false,
    },
    own: createOwnCalls([], () => true),
    leaves: () => true,
    openLink() {},
    toOld() {},
    moved() {},
    lost() {},
  });
  session.fromPartition = from;
  return pages.view;
}

/*
  The line under the strip of the sidebar and the line under the top bar of the
  page beside it, in points of the window, at each zoom. The heights are read
  from the style of each part and from what the app adds to it.
*/

const source = (file: string) =>
  readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

/** The steps of the View menu around these sizes, and the sizes themselves. */
const ZOOMS = [
  ...[-3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8].map((step) => 1.2 ** (step / 2)),
  ...[0.8, 1.25, 1.5, 2],
];

const bars = [
  {
    name: "the bar of the app's own pages",
    async open(t: TestContext) {
      const { app, press, stage, pages } = await withBoth(t);
      let view: ReturnType<typeof realPagesView> | null = null;
      pages.open = async () => {
        view ??= realPagesView();
        pages.view = view as unknown as typeof pages.view;
        pages.state = 'open';
      };
      press('apps');
      await tick();
      app.coverChanged();
      const contents = pages.view?.webContents as unknown as FakeContents;
      return { app, contents, stage };
    },
    // The class of its header.
    height: () =>
      /data-app-title=""\s+className="flex h-\[([^\]]+)\]/.exec(
        source('pages/src/ui/app/frame.tsx')
      )?.[1],
  },
  {
    name: 'the bar of This Mac',
    async open(t: TestContext) {
      const { app, choose, stage } = await openWindow(t);
      choose('Only on this Mac');
      await tick();
      await tick();
      const contents = seen.contents.find((one) =>
        String((one as { url?: string }).url).includes('this-mac')
      ) as FakeContents;
      assert.ok(contents);
      return { app, contents, stage };
    },
    height: () =>
      /\.top \{[^}]*?\n {2}height: ([^;]+);/.exec(
        source('assets/this-mac/more.css')
      )?.[1],
  },
];

/** What the app adds to a page from now on. */
function styleOf(contents: FakeContents): () => string {
  const added: string[] = [];
  contents.insertCSS = async (css: string) => {
    added.push(css);
    return String(added.length);
  };
  Object.assign(contents, { removeInsertedCSS: async () => {} });
  return () => added.join('\n');
}

/** A CSS length, with the last height that the app gave this page. */
function pixels(value: string, added: string): number {
  const named = /var\(--top-room,\s*(?:\$\{TOP_ROOM\}px|([\d.]+)px)\)/.exec(
    value
  );
  if (!named) return Number.parseFloat(value);
  const given = [...added.matchAll(/--top-room: ([\d.]+)px/g)].at(-1)?.[1];
  return Number(given ?? named[1] ?? 52);
}

const folded = (t: TestContext) => {
  const fold = new BarFold(null);
  fold.choose(1280, true);
  sidebar.fold = fold;
  t.after(() => {
    sidebar.fold = null;
  });
};

const viewOf = (stage: View, contents: FakeContents | undefined) =>
  stage.children.find(
    (view) => (view as { webContents?: unknown }).webContents === contents
  );
const part = (name: string) =>
  seen.contents.findLast(
    ({ preferences, destroyed }) => !destroyed && preferences.partition === name
  );

for (const { name, height, open } of bars)
  test(`at every zoom, the line under ${name} meets the sidebar's`, async (t) => {
    folded(t);
    const { app, contents: page, stage } = await open(t);
    const bar = seen.contents[0] as FakeContents;
    const strip = /\.strip \{[^}]*?height: ([^;]+);/.exec(BAR_STYLE)?.[1];
    const header = height();
    assert.ok(strip && header);
    const pageStyle = styleOf(page);
    const barStyle = styleOf(bar);
    const window = app.window as unknown as BaseWindow;
    let buttons = { x: 14, y: 20 };
    Object.assign(window, {
      setWindowButtonPosition: (at: typeof buttons) => {
        buttons = at;
      },
    });
    page.emit('dom-ready');
    bar.emit('dom-ready');
    for (const zoom of ZOOMS) {
      page.zoomLevel = Math.log(zoom) / Math.log(1.2);
      // As after a load: the app looks at the zoom again.
      page.emit('dom-ready');
      await tick();
      const ofBar = pixels(strip, barStyle());
      const ofPage = pixels(header, pageStyle()) * zoom;
      const at = `at ${Math.round(zoom * 100)} %`;
      assert.ok(
        Math.abs(ofBar - ofPage) < 0.01,
        `${at}: the sidebar's line is at ${ofBar}, the page's at ${ofPage.toFixed(2)}`
      );
      // The bar never gets smaller than the window buttons need.
      assert.ok(ofBar >= 52, at);
      // They keep their place in its middle, and the button beside them too.
      const { y } = buttons;
      assert.ok(Math.abs(y + 6 - ofBar / 2) <= 0.5, `${at}: buttons at ${y}`);
      const expand = viewOf(stage(), part('app-bar-expand'))?.bounds;
      assert.ok(expand);
      assert.ok(
        Math.abs(expand.y + expand.height / 2 - ofBar / 2) <= 0.5,
        `${at}: the sidebar button is at ${expand.y}`
      );
    }
  });

test('the row of a website grows with the sidebar that is zoomed in', async (t) => {
  folded(t);
  const { stage } = await openWindow(t);
  const bar = seen.contents[0] as FakeContents;
  const row = part('app-bar-expand') as FakeContents;
  const style = styleOf(row);
  row.emit('dom-ready');
  bar.zoomLevel = Math.log(1.5) / Math.log(1.2);
  bar.emit('dom-ready');
  await tick();
  assert.equal(viewOf(stage(), row)?.bounds.height, 78);
  // The page in the view draws its row and line at that height too.
  const drawn = style().matchAll(/--top-room: (\d+)px; --top-line: [\d.]+px;/g);
  assert.equal([...drawn].at(-1)?.[1], '78');
});
