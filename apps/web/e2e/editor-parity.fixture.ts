import { expect, type Page, test } from '@playwright/test';

// Runs against packages/ui/fixtures/editor-parity (port 5216): the shared
// rich-text editor with headings, lists, a task list and a table.
//   bunx vite build --config packages/ui/fixtures/editor-parity/vite.config.ts --outDir <dir>
//   bunx vite preview --config packages/ui/fixtures/editor-parity/vite.config.ts --outDir <dir>
//   bunx playwright test -c apps/web/playwright.editor-parity.config.ts

type Rect = { left: number; top: number; right: number; bottom: number };

type FixtureNode = { type?: string; text?: string; content?: FixtureNode[] };

declare global {
  interface Window {
    /** Set by the fixture page once the editor mounts. */
    fixtureEditor?: { getJSON(): FixtureNode };
  }
}

async function open(page: Page) {
  await page.goto('/');
  await expect(page.locator('.ProseMirror')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => Boolean(window.fixtureEditor)))
    .toBe(true);
}

/** Top-level node types, and each top-level list's item texts. */
function outline(page: Page) {
  return page.evaluate(() => {
    const doc = window.fixtureEditor?.getJSON();
    return (doc?.content ?? []).map((node) =>
      node.type?.endsWith('List')
        ? `${node.type}[${(node.content ?? [])
            .map((item) => item.content?.[0]?.content?.[0]?.text ?? '')
            .join('|')}]`
        : `${node.type}:${node.content?.[0]?.text ?? ''}`
    );
  });
}

/** The box of the first character of `text`, as rendered. */
function firstCharBox(page: Page, text: string) {
  return page.evaluate((needle) => {
    const walker = document.createTreeWalker(
      document.querySelector('.ProseMirror') as Node,
      NodeFilter.SHOW_TEXT
    );
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const index = node.textContent?.indexOf(needle) ?? -1;
      if (index !== 0) continue;
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, 1);
      const r = range.getBoundingClientRect();
      const block = (node.parentElement as HTMLElement).closest(
        'li, p, h1, h2, h3, summary'
      ) as HTMLElement;
      const b = block.getBoundingClientRect();
      return {
        char: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
        block: { left: b.left, top: b.top, right: b.right, bottom: b.bottom },
      };
    }
    throw new Error(`No text starting with ${needle}`);
  }, text);
}

async function hoverText(page: Page, text: string) {
  const { char } = await firstCharBox(page, text);
  await page.mouse.move(char.left + 2, (char.top + char.bottom) / 2);
}

async function visibleHandle(page: Page): Promise<Rect> {
  const handle = page.getByTestId('block-drag-handle');
  await expect(handle).toBeVisible();
  // The handle is placed asynchronously; wait until it settles.
  let last = '';
  await expect
    .poll(async () => {
      const box = await handle.boundingBox();
      const key = JSON.stringify(box);
      const stable = key === last;
      last = key;
      return stable;
    })
    .toBe(true);
  const box = await handle.boundingBox();
  if (!box) throw new Error('drag handle has no box');
  return {
    left: box.x,
    top: box.y,
    right: box.x + box.width,
    bottom: box.y + box.height,
  };
}

const mid = (r: Rect) => (r.top + r.bottom) / 2;

test.describe('drag handles', () => {
  for (const text of [
    'Strategic planning',
    'Goals',
    'Steps',
    'Opening paragraph',
    'First goal',
    'Nested goal',
    'Step one',
    'Write the brief',
  ]) {
    test(`centres on the first line of "${text}" and clears its marker`, async ({
      page,
    }) => {
      await open(page);
      await hoverText(page, text);
      const handle = await visibleHandle(page);
      const { char, block } = await firstCharBox(page, text);

      expect(Math.abs(mid(handle) - mid(char))).toBeLessThanOrEqual(3);
      // Never on top of the text, and for list items left of the marker.
      expect(handle.right).toBeLessThanOrEqual(char.left);
      const markerRoom = await page.evaluate((needle) => {
        const li = [...document.querySelectorAll('.ProseMirror li')].find(
          (el) => el.textContent?.startsWith(needle)
        ) as HTMLElement | undefined;
        if (!li || getComputedStyle(li).display !== 'list-item') return 0;
        return Number.parseFloat(
          getComputedStyle(li.parentElement as HTMLElement).marginLeft
        );
      }, text);
      expect(handle.right).toBeLessThanOrEqual(block.left - markerRoom + 1);
    });
  }

  test('moves a paragraph by dragging its handle', async ({ page }) => {
    await open(page);
    await hoverText(page, 'Closing paragraph');
    const handle = await visibleHandle(page);
    const target = await firstCharBox(page, 'Opening paragraph');

    await page.mouse.move(handle.left + 6, mid(handle));
    await page.mouse.down();
    await page.mouse.move(target.block.left + 20, target.block.top + 2, {
      steps: 12,
    });
    await page.mouse.up();

    const order = await outline(page);
    expect(order.indexOf('paragraph:Closing paragraph.')).toBeLessThan(
      order.indexOf('paragraph:Opening paragraph for the fixture document.')
    );
  });

  test('dragging the block between two lists away merges them', async ({
    page,
  }) => {
    await open(page);
    await hoverText(page, 'Between lists');
    const handle = await visibleHandle(page);
    const target = await firstCharBox(page, 'Opening paragraph');

    await page.mouse.move(handle.left + 6, mid(handle));
    await page.mouse.down();
    await page.mouse.move(target.block.left + 20, target.block.top + 2, {
      steps: 12,
    });
    await page.mouse.up();

    expect(await outline(page)).toContain(
      'bulletList[First goal|Second goal|Third goal]'
    );
  });

  test('dragging a toggle by its title moves the whole toggle', async ({
    page,
  }) => {
    await open(page);
    await hoverText(page, 'Toggle title');
    const handle = await visibleHandle(page);
    const target = await firstCharBox(page, 'Opening paragraph');

    await page.mouse.move(handle.left + 6, mid(handle));
    await page.mouse.down();
    await page.mouse.move(target.block.left + 20, target.block.top + 2, {
      steps: 12,
    });
    await page.mouse.up();

    const toggles = await page.evaluate(() =>
      (window.fixtureEditor?.getJSON().content ?? [])
        .map((node, index) => ({ node, index }))
        .filter(({ node }) => node.type === 'details')
        .map(({ node, index }) => ({
          index,
          parts: (node.content ?? []).map(
            (part) =>
              `${part.type}:${
                part.type === 'detailsSummary'
                  ? (part.content?.[0]?.text ?? '')
                  : (part.content?.[0]?.content?.[0]?.text ?? '')
              }`
          ),
        }))
    );
    expect(toggles).toHaveLength(1);
    expect(toggles[0]?.parts).toEqual([
      'detailsSummary:Toggle title',
      'detailsContent:Toggle body',
    ]);
    const order = await outline(page);
    expect(toggles[0]?.index).toBeLessThan(
      order.indexOf('paragraph:Opening paragraph for the fixture document.')
    );
  });
});

test.describe('lists', () => {
  test('backspacing away the paragraph between two lists merges them', async ({
    page,
  }) => {
    await open(page);
    const text = 'Between lists';
    const { block } = await firstCharBox(page, text);
    // Click past the end of the line: Home and End jump to the document's
    // ends on macOS, so the caret is placed by pointer instead.
    await page.mouse.click(block.right - 2, (block.top + block.bottom) / 2);
    for (let i = 0; i <= text.length; i++)
      await page.keyboard.press('Backspace');

    expect(await outline(page)).toContain(
      'bulletList[First goal|Second goal|Third goal]'
    );
  });
});

test.describe('keyboard', () => {
  const caretInEditor = (page: Page) =>
    page.evaluate(() =>
      document.querySelector('.ProseMirror')?.contains(document.activeElement)
    );

  /**
   * Clicks into `text` and waits until the editor's selection is there: the
   * editor applies a click's selection a moment after the click, and a key
   * pressed before that acts on the previous selection.
   */
  async function clickInto(page: Page, text: string) {
    await page.getByText(text, { exact: true }).click();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.fixtureEditor?.state.selection.$from.parent.textContent ?? ''
        )
      )
      .toBe(text);
  }

  test('Tab indents a list item and stays in the editor on a first item', async ({
    page,
  }) => {
    await open(page);
    await clickInto(page, 'Step two');
    await page.keyboard.press('Tab');
    expect(await outline(page)).toContain('orderedList[Step one]');

    await clickInto(page, 'First goal');
    await page.keyboard.press('Tab');
    expect(await caretInEditor(page)).toBe(true);
  });

  test('Escape then Tab moves focus out of the editor', async ({ page }) => {
    await open(page);
    await clickInto(page, 'First goal');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    expect(await caretInEditor(page)).toBe(false);
  });

  test('Escape then Shift+Tab leaves without outdenting', async ({ page }) => {
    await open(page);
    const before = await outline(page);
    await clickInto(page, 'Nested goal');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+Tab');
    expect(await caretInEditor(page)).toBe(false);
    expect(await outline(page)).toEqual(before);
  });

  test('Tab moves between table cells and adds a row after the last', async ({
    page,
  }) => {
    await open(page);
    await clickInto(page, 'Ana');
    await page.keyboard.press('Tab');
    await expect
      .poll(() =>
        page.evaluate(
          () => document.querySelectorAll('.ProseMirror table tr').length
        )
      )
      .toBe(3);
    expect(await caretInEditor(page)).toBe(true);
  });
});

test.describe('tables', () => {
  function tableShape(page: Page) {
    return page.evaluate(() => {
      const table = document.querySelector('.ProseMirror table');
      return {
        rows: table?.querySelectorAll('tr').length ?? 0,
        columns: table?.querySelector('tr')?.children.length ?? 0,
      };
    });
  }

  test('the table menu appears with the caret in a cell and inserts rows', async ({
    page,
  }) => {
    await open(page);
    await page.getByRole('cell', { name: 'Launch' }).click();
    const menu = page.getByTestId('table-menu');
    await expect(menu).toBeVisible();

    await menu.getByRole('button', { name: 'Insert row below' }).click();
    await menu.getByRole('button', { name: 'Insert column right' }).click();
    expect(await tableShape(page)).toEqual({ rows: 3, columns: 3 });
  });

  test('right-clicking a cell opens the table actions', async ({ page }) => {
    await open(page);
    await page.getByRole('cell', { name: 'Ana' }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete column' }).click();
    expect(await tableShape(page)).toEqual({ rows: 2, columns: 1 });
  });

  test('dragging a column edge resizes the column', async ({ page }) => {
    await open(page);
    const header = page.getByRole('columnheader', { name: 'Name' });
    const before = await header.boundingBox();
    if (!before) throw new Error('no header box');
    const edgeX = before.x + before.width - 1;
    const y = before.y + before.height / 2;

    await page.mouse.move(edgeX - 6, y);
    await page.mouse.move(edgeX, y, { steps: 4 });
    // prosemirror-tables draws the handle in every cell of the column.
    await expect(page.locator('.column-resize-handle').first()).toBeVisible();
    await page.mouse.down();
    await page.mouse.move(edgeX + 80, y, { steps: 8 });
    await page.mouse.up();

    const after = await header.boundingBox();
    expect(after?.width ?? 0).toBeGreaterThan(before.width + 60);
  });
});
