import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MindCreateBoardForm } from './MindCreateBoardDialog.tsx';
import { WorldsMindBoardFrame } from './WorldsMindBoardFrame.tsx';
import { WorldsMindLibraryView } from './WorldsMindLibraryView.tsx';
import {
  filterBoards,
  labsHandoffHref,
  mindBoardHref,
  mindCopy,
  resolveMindCopy,
  type SurfaceLocale,
} from './surface-copy.ts';

const locales: SurfaceLocale[] = ['en', 'vi'];
const noop = async () => {};
const boards = [
  { id: 'b/1', title: 'Hall layout', description: 'Booth zones', nodeCount: 4 },
  { id: 'b2', title: 'Vendors', updatedAt: '2026-11-20T00:00:00Z' },
];

/** Every text-entry control must carry a non-empty placeholder. */
function placeholders(html: string) {
  const tags = html.match(/<(input|textarea)\b[^>]*>/g) ?? [];
  const entry = tags.filter(
    (tag) => !/type="(radio|checkbox|file|hidden)"/.test(tag)
  );
  expect(entry.length).toBeGreaterThan(0);
  return entry.map((tag) => {
    const value = /placeholder="([^"]+)"/.exec(tag)?.[1];
    expect(value, tag).toBeTruthy();
    return value;
  });
}

function library(
  locale: SurfaceLocale,
  state: Parameters<typeof WorldsMindLibraryView>[0]['state']
) {
  return renderToStaticMarkup(
    <WorldsMindLibraryView
      wsId="ws 1"
      locale={locale}
      state={state}
      onCreateBoard={noop}
    />
  );
}

describe('WorldsMindLibraryView', () => {
  it.each(locales)(
    'renders %s copy with a localized search placeholder',
    (locale) => {
      const html = library(locale, { status: 'ready', boards });
      expect(html).toContain(mindCopy[locale].libraryTitle);
      expect(placeholders(html)).toEqual([mindCopy[locale].searchPlaceholder]);
    }
  );

  it('switches every visible label between English and Vietnamese', () => {
    const en = library('en', { status: 'ready', boards: [] });
    const vi = library('vi', { status: 'ready', boards: [] });
    expect(en).toContain('No boards yet');
    expect(vi).toContain('Chưa có bảng nào');
    expect(vi).not.toContain('No boards yet');
  });

  it('links board cards to the workspace board route', () => {
    const html = library('en', { status: 'ready', boards });
    expect(html).toContain(`href="${mindBoardHref('ws 1', 'b/1')}"`);
    expect(mindBoardHref('ws 1', 'b/1')).toBe(
      '/worlds/mind/ws%201/boards/b%2F1'
    );
    expect(html).toContain('4 nodes · 0 edges');
  });

  it('renders loading and error states', () => {
    expect(library('en', { status: 'loading' })).toContain('aria-busy="true"');
    const error = renderToStaticMarkup(
      <WorldsMindLibraryView
        wsId="w"
        state={{ status: 'error' }}
        onCreateBoard={noop}
        onRetry={() => {}}
      />
    );
    expect(error).toContain('role="alert"');
    expect(error).toContain(mindCopy.en.retry);
  });

  it('filters boards by title and description', () => {
    expect(filterBoards(boards, 'zones').map((b) => b.id)).toEqual(['b/1']);
    expect(filterBoards(boards, '  ')).toHaveLength(2);
    expect(filterBoards(boards, 'missing')).toEqual([]);
  });

  it('lets callers override individual strings', () => {
    expect(resolveMindCopy('vi', { createBoard: 'X' }).createBoard).toBe('X');
  });
});

describe('MindCreateBoardForm', () => {
  it.each(locales)(
    'localizes the %s title and description placeholders',
    (locale) => {
      const html = renderToStaticMarkup(
        <MindCreateBoardForm
          copy={resolveMindCopy(locale)}
          onCreate={noop}
          onCancel={() => {}}
        />
      );
      expect(placeholders(html)).toEqual([
        mindCopy[locale].titlePlaceholder,
        mindCopy[locale].descriptionPlaceholder,
      ]);
    }
  );
});

describe('WorldsMindBoardFrame', () => {
  it.each(locales)('localizes %s search and prompt placeholders', (locale) => {
    const html = renderToStaticMarkup(
      <WorldsMindBoardFrame
        wsId="ws"
        board={{ id: 'b1', title: 'Hall' }}
        locale={locale}
        searchQuery=""
        onSearchChange={() => {}}
        patches={[
          {
            id: 'p1',
            summary: 'Group',
            additions: 2,
            removals: 1,
            state: 'pending',
          },
          {
            id: 'p2',
            summary: 'Rename',
            additions: 0,
            removals: 0,
            state: 'applied',
          },
        ]}
        onProposePatch={noop}
        onApplyPatch={() => {}}
        onDiscardPatch={() => {}}
      />
    );
    expect(placeholders(html)).toEqual([
      mindCopy[locale].boardSearchPlaceholder,
      mindCopy[locale].promptPlaceholder,
    ]);
    expect(html).toContain(mindCopy[locale].apply);
    expect(html).toContain(mindCopy[locale].patchApplied);
    expect(html).toContain(
      `href="${labsHandoffHref('ws', 'b1').replaceAll('&', '&amp;')}"`
    );
    expect(html).toContain('href="/worlds/mind/ws"');
  });

  it('hands off to the canonical Labs route', () => {
    expect(labsHandoffHref('ws', 'b1')).toBe(
      '/worlds/labs?mindWs=ws&mindBoard=b1'
    );
  });
});
