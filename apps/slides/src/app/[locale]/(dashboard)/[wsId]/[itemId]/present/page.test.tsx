import { SlidesItemPresenter } from '@tuturuuu/ui/office/workspace/slides-item-presenter';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { initialSlideIndex, slidesHref } from '../../_lib/routes';
import SlidesPresentPage from './page';

const ITEM = '00000000-0000-4000-8000-000000000001';
const mock = vi.hoisted(() => ({ load: vi.fn() }));

vi.mock('../../_lib/context', () => ({ loadSlidesItem: mock.load }));
vi.mock('@tuturuuu/start-bridge/next/server', () => ({
  connection: async () => {},
}));
vi.mock('next-intl/server', () => ({
  getLocale: async () => 'vi',
  getTranslations: async () => (key: string) => key,
}));

function deck(markdown: string, canEdit = true) {
  return {
    wsId: 'resolved-id',
    access: { canRead: true, canEdit, canManage: false },
    item: {
      id: ITEM,
      kind: 'slides',
      title: 'Quarterly review',
      revision: 3,
      content_schema: 'slides',
      content_schema_version: 1,
      content: { markdown },
    },
  };
}

function find(node: ReactNode, type: unknown): ReactElement | null {
  if (!isValidElement(node)) return null;
  if (node.type === type) return node;
  const { children, action } = node.props as {
    children?: ReactNode;
    action?: ReactNode;
  };
  for (const child of [children, action].flat()) {
    const match = find(child as ReactNode, type);
    if (match) return match;
  }
  return null;
}

async function render(slide?: string | string[]) {
  return SlidesPresentPage({
    params: Promise.resolve({ wsId: 'acme', itemId: ITEM }),
    searchParams: Promise.resolve(slide === undefined ? {} : { slide }),
  });
}

beforeEach(() => mock.load.mockResolvedValue(deck('# One\n\n---\n\n# Two')));

describe('Slides presenter route', () => {
  it('loads the deck through the admitted workspace and opens ?slide=N', async () => {
    const presenter = find(await render('2'), SlidesItemPresenter);
    expect(mock.load).toHaveBeenCalledWith('acme', ITEM);
    expect(presenter?.props).toMatchObject({
      initialIndex: 1,
      editorHref: `/acme/${ITEM}`,
    });
  });

  it.each([
    [undefined, 0],
    ['0', 0],
    ['-3', 0],
    ['2.5', 0],
    ['abc', 0],
    [['2', '3'], 0],
    ['4', 3],
  ])('reads ?slide=%j as index %i', (slide, index) => {
    expect(initialSlideIndex(slide)).toBe(index);
  });

  it('keeps encoded workspace and item segments in app-relative links', () => {
    const href = slidesHref('a b');
    expect(href.base).toBe('/a%20b');
    expect(href.present(ITEM)).toBe(`/a%20b/${ITEM}/present`);
    expect(href.page('c/d')).toBe('/a%20b?cursor=c%2Fd');
  });
});
