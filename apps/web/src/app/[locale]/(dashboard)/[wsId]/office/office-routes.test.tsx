// @vitest-environment node
import { InternalApiError } from '@tuturuuu/internal-api';
import {
  cloneElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const wsId = 'f5000000-0000-4000-8000-000000000010';
const sheetId = 'f5000000-0000-4000-8000-000000000011';
const slidesId = 'f5000000-0000-4000-8000-000000000012';
const cursorId = 'f5000000-0000-4000-8000-000000000099';

const mocks = vi.hoisted(() => ({
  connection: vi.fn(),
  getFeatureFlag: vi.fn(),
  listItems: vi.fn(),
  getItem: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: mocks.connection }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children?: ReactNode;
  }) => (
    <a href={href} {...(rest as object)}>
      {children}
    </a>
  ),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async (ns?: string) => (key: string) =>
    ns ? `${ns}.${key}` : key,
  getFormatter: async () => ({
    dateTime: (date: Date) => date.toISOString().slice(0, 10),
  }),
}));
vi.mock('@tuturuuu/utils/feature-flags/core', () => ({
  getFeatureFlag: mocks.getFeatureFlag,
}));
vi.mock('@tuturuuu/internal-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tuturuuu/internal-api')>()),
  withForwardedInternalApiAuth: () => ({}),
}));
vi.mock('@tuturuuu/internal-api/office', () => ({
  workspaceOffice: () => ({
    listItems: mocks.listItems,
    getItem: mocks.getItem,
  }),
}));
vi.mock('@/components/workspace-wrapper', () => ({
  default: async ({
    params,
    children,
  }: {
    params: Promise<Record<string, string>>;
    children: (resolved: Record<string, string>) => Promise<ReactNode>;
  }) => children(await params),
}));
vi.mock('@tuturuuu/ui/office/workspace/office-new-item-form', () => ({
  OfficeNewItemForm: ({ wsId: w, kind }: { wsId: string; kind: string }) => (
    <div data-testid="new-item-form" data-ws={w} data-kind={kind} />
  ),
}));
vi.mock('@tuturuuu/ui/office/workspace/sheets-item-editor', () => ({
  SheetsItemEditor: ({
    itemId,
    readOnly,
  }: {
    itemId: string;
    readOnly: boolean;
  }) => (
    <div
      data-testid="sheets-editor"
      data-id={itemId}
      data-readonly={String(readOnly)}
    />
  ),
}));
vi.mock('@tuturuuu/ui/office/workspace/slides-item-editor', () => ({
  SlidesItemEditor: ({
    itemId,
    readOnly,
    initialSource,
  }: {
    itemId: string;
    readOnly: boolean;
    initialSource: string;
  }) => (
    <div
      data-testid="slides-editor"
      data-id={itemId}
      data-readonly={String(readOnly)}
      data-source={initialSource}
    />
  ),
}));
vi.mock('@tuturuuu/ui/office/workspace/slides-item-presenter', () => ({
  SlidesItemPresenter: ({
    slides,
    initialIndex,
  }: {
    slides: unknown[];
    initialIndex: number;
  }) => (
    <div
      data-testid="slides-presenter"
      data-count={String(slides.length)}
      data-index={String(initialIndex)}
    />
  ),
}));
vi.mock('@tuturuuu/ui/office/workspace/office-editor-notices', () => ({
  OfficeUnsupportedContent: () => <div data-testid="unsupported-content" />,
}));
vi.mock('./_components/office-item-header', () => ({
  OfficeItemHeader: ({
    title,
    readOnly,
    action,
  }: {
    title: string;
    readOnly: boolean;
    action?: ReactNode;
  }) => (
    <header data-testid="item-header" data-readonly={String(readOnly)}>
      <h1>{title}</h1>
      {action}
    </header>
  ),
}));

import OfficeSheetsItemPage from './sheets/[itemId]/page';
import OfficeNewSheetsPage from './sheets/new/page';
import OfficeSheetsPage from './sheets/page';
import OfficeSlidesItemPage from './slides/[itemId]/page';
import OfficeSlidesPresentPage from './slides/[itemId]/present/page';
import OfficeNewSlidesPage from './slides/new/page';
import OfficeSlidesPage from './slides/page';

async function resolveNode(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolveNode));
  if (!isValidElement<{ children?: ReactNode }>(node)) return node;
  if (typeof node.type === 'function') {
    const fn = node.type as (props: unknown) => ReactNode | Promise<ReactNode>;
    return resolveNode(await fn(node.props));
  }
  if (node.props.children === undefined) return node;
  const children = await resolveNode(node.props.children);
  return Array.isArray(children)
    ? cloneElement(node, undefined, ...children)
    : cloneElement(node, undefined, children);
}

async function renderAsync(element: Promise<ReactNode>) {
  return renderToStaticMarkup(
    (await resolveNode(await element)) as ReactElement
  );
}

const p = <T,>(value: T) => Promise.resolve(value);
const wsParams = () => ({ params: p({ wsId }) });
const itemParams = (itemId: string) => ({ params: p({ wsId, itemId }) });
const listProps = (cursor?: string) => ({
  params: p({ wsId }),
  searchParams: p(cursor === undefined ? {} : { cursor }),
});
const presentProps = (itemId: string, slide?: string) => ({
  params: p({ wsId, itemId }),
  searchParams: p(slide === undefined ? {} : { slide }),
});

function makeItem(
  kind: 'sheet' | 'slides',
  overrides: Record<string, unknown> = {}
) {
  const isSheet = kind === 'sheet';
  return {
    item: {
      id: isSheet ? sheetId : slidesId,
      ws_id: wsId,
      kind,
      title: isSheet ? 'Q1 Budget' : 'Quarterly Deck',
      content: isSheet
        ? {
            sheets: [
              {
                id: 's1',
                name: 'Data',
                columnCount: 4,
                rowCount: 4,
                cells: {},
              },
            ],
            activeSheetId: 's1',
          }
        : { markdown: '# Slide 1\n\n---\n\n# Slide 2' },
      content_schema: kind,
      content_schema_version: 1,
      revision: isSheet ? 3 : 2,
      updated_at: '2026-11-29T00:00:00Z',
      ...overrides,
    },
    access: { canRead: true, canEdit: true, canManage: true },
  };
}
const sheetItem = (overrides?: Record<string, unknown>) =>
  makeItem('sheet', overrides);
const slidesItem = (overrides?: Record<string, unknown>) =>
  makeItem('slides', overrides);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.connection.mockResolvedValue(undefined);
  mocks.getFeatureFlag.mockResolvedValue(true);
  mocks.listItems.mockResolvedValue({ items: [], next_cursor: null });
  mocks.getItem.mockResolvedValue(sheetItem());
});

describe('flag-gated /office/sheets and /office/slides dashboard routes', () => {
  it.each([
    [
      'sheet',
      'ENABLE_SHEETS',
      'ENABLE_SLIDES',
      () => [
        () => renderAsync(OfficeSheetsPage(listProps())),
        () => renderAsync(OfficeNewSheetsPage(wsParams())),
        () => renderAsync(OfficeSheetsItemPage(itemParams(sheetId))),
      ],
    ],
    [
      'slides',
      'ENABLE_SLIDES',
      'ENABLE_SHEETS',
      () => [
        () => renderAsync(OfficeSlidesPage(listProps())),
        () => renderAsync(OfficeNewSlidesPage(wsParams())),
        () => renderAsync(OfficeSlidesItemPage(itemParams(slidesId))),
        () => renderAsync(OfficeSlidesPresentPage(presentProps(slidesId))),
      ],
    ],
  ] as const)(
    'calls notFound on all %s routes when %s is off without fetching data',
    async (_kind, offFlag, onFlag, buildRoutes) => {
      mocks.getFeatureFlag.mockImplementation(
        async (_ws: string, flag: string) => flag === onFlag
      );
      const routes = buildRoutes();
      for (const render of routes) {
        await expect(render()).rejects.toThrow('NEXT_NOT_FOUND');
      }
      expect(mocks.notFound).toHaveBeenCalledTimes(routes.length);
      expect(mocks.getFeatureFlag).toHaveBeenCalledWith(wsId, offFlag);
      expect(mocks.listItems).not.toHaveBeenCalled();
      expect(mocks.getItem).not.toHaveBeenCalled();
    }
  );

  it('propagates flag lookup errors rather than failing open', async () => {
    mocks.getFeatureFlag.mockRejectedValueOnce(new Error('flag service down'));
    await expect(renderAsync(OfficeSheetsPage(listProps()))).rejects.toThrow(
      'flag service down'
    );
    expect(mocks.listItems).not.toHaveBeenCalled();
  });

  it('renders /office/sheets list, new, and item editor routes when ENABLE_SHEETS is on', async () => {
    mocks.listItems.mockResolvedValueOnce({
      items: [sheetItem().item, slidesItem().item],
      next_cursor: cursorId,
    });
    const listHtml = await renderAsync(
      OfficeSheetsPage(listProps('not-a-uuid'))
    );
    expect(mocks.listItems).toHaveBeenCalledWith({ kind: 'sheet' });
    expect(listHtml).toContain(`/${wsId}/office/sheets/${sheetId}`);
    expect(listHtml).toContain('Q1 Budget');
    expect(listHtml).not.toContain('Quarterly Deck');
    expect(listHtml).toContain(`?cursor=${cursorId}`);

    const newHtml = await renderAsync(OfficeNewSheetsPage(wsParams()));
    expect(newHtml).toContain('data-testid="new-item-form"');
    expect(newHtml).toContain('data-kind="sheet"');

    const editHtml = await renderAsync(
      OfficeSheetsItemPage(itemParams(sheetId))
    );
    expect(editHtml).toContain('data-testid="sheets-editor"');
    expect(editHtml).toContain('data-readonly="false"');

    mocks.getItem.mockResolvedValueOnce({
      ...sheetItem(),
      access: { canRead: true, canEdit: false, canManage: false },
    });
    expect(
      await renderAsync(OfficeSheetsItemPage(itemParams(sheetId)))
    ).toContain('data-readonly="true"');

    mocks.getItem.mockResolvedValueOnce(
      sheetItem({ content_schema_version: 2 })
    );
    const unsupportedHtml = await renderAsync(
      OfficeSheetsItemPage(itemParams(sheetId))
    );
    expect(unsupportedHtml).toContain('data-testid="unsupported-content"');
    expect(unsupportedHtml).not.toContain('data-testid="sheets-editor"');
  });

  it('renders /office/slides list, new, editor, and presenter routes when ENABLE_SLIDES is on', async () => {
    mocks.listItems.mockResolvedValueOnce({
      items: [slidesItem().item],
      next_cursor: null,
    });
    const listHtml = await renderAsync(OfficeSlidesPage(listProps(cursorId)));
    expect(mocks.listItems).toHaveBeenCalledWith({
      kind: 'slides',
      cursor: cursorId,
    });
    expect(listHtml).toContain(`/${wsId}/office/slides/${slidesId}`);
    expect(await renderAsync(OfficeNewSlidesPage(wsParams()))).toContain(
      'data-kind="slides"'
    );

    mocks.getItem.mockResolvedValueOnce(slidesItem());
    const editHtml = await renderAsync(
      OfficeSlidesItemPage(itemParams(slidesId))
    );
    expect(editHtml).toContain('data-testid="slides-editor"');
    expect(editHtml).toContain(`/${wsId}/office/slides/${slidesId}/present`);

    mocks.getItem.mockResolvedValueOnce(slidesItem());
    const presentHtml = await renderAsync(
      OfficeSlidesPresentPage(presentProps(slidesId, '2'))
    );
    expect(presentHtml).toContain('data-testid="slides-presenter"');
    expect(presentHtml).toContain('data-count="2"');
    expect(presentHtml).toContain('data-index="1"');

    mocks.getItem.mockResolvedValueOnce(
      slidesItem({ content: { markdown: ' ' } })
    );
    const emptyPresentHtml = await renderAsync(
      OfficeSlidesPresentPage(presentProps(slidesId, '0'))
    );
    expect(emptyPresentHtml).not.toContain('data-testid="slides-presenter"');
    expect(emptyPresentHtml).toContain(`/${wsId}/office/slides/${slidesId}`);
  });

  it('maps invalid ids, mismatched kinds, and denied API statuses to notFound while rethrowing 500', async () => {
    await expect(
      renderAsync(OfficeSheetsItemPage(itemParams('not-a-uuid')))
    ).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mocks.getItem).not.toHaveBeenCalled();

    mocks.getItem.mockResolvedValueOnce(sheetItem());
    await expect(
      renderAsync(OfficeSlidesItemPage(itemParams(sheetId)))
    ).rejects.toThrow('NEXT_NOT_FOUND');

    mocks.getItem.mockRejectedValueOnce(new InternalApiError('Forbidden', 403));
    await expect(
      renderAsync(OfficeSheetsItemPage(itemParams(sheetId)))
    ).rejects.toThrow('NEXT_NOT_FOUND');

    mocks.getItem.mockRejectedValueOnce(
      new InternalApiError('Server error', 500)
    );
    await expect(
      renderAsync(OfficeSheetsItemPage(itemParams(sheetId)))
    ).rejects.toThrow('Server error');
  });
});
