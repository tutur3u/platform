import { isValidElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ReadinessBoard,
  type ReadinessFilter,
} from '@/components/edufest-2026/readiness-board';
import { EDUFEST_READINESS } from '@/lib/edufest-2026/readiness-data';

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  connection: vi.fn().mockResolvedValue(undefined),
}));

const mocks = vi.hoisted(() => ({
  resolveEdufestStaffAccess: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('not-found');
  }),
}));

vi.mock('@/lib/edufest-2026/staff-access', () => ({
  resolveEdufestStaffAccess: mocks.resolveEdufestStaffAccess,
}));

vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: unknown;
  }) => (
    <a href={href} {...(rest as object)}>
      {children as never}
    </a>
  ),
}));

vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));

const { default: Page } = await import('./page');

type BoardProps = {
  items: typeof EDUFEST_READINESS;
  now: number;
  locale: 'en' | 'vi';
  filter: ReadinessFilter;
  basePath: string;
};

async function renderPage(status?: string) {
  const element = (await Page({
    params: Promise.resolve({ locale: 'en', wsId: 'internal' }),
    searchParams: Promise.resolve({ status }),
  })) as ReactElement<BoardProps>;
  expect(isValidElement(element)).toBe(true);
  return renderToStaticMarkup(await ReadinessBoard(element.props));
}

/** Text that exists only on the staff board: owners, blockers, fallbacks. */
const STAFF_ONLY = EDUFEST_READINESS.flatMap((item) => [
  item.ownerLane,
  item.fallback.en,
  ...(item.blocker ? [item.blocker.en] : []),
  ...item.evidence.map((link) => link.url),
]);

describe('EduFest 2026 staff readiness page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  for (const reason of ['signed_out', 'not_staff', 'not_member', 'not_root'])
    it(`returns notFound and renders no readiness data when ${reason}`, async () => {
      mocks.resolveEdufestStaffAccess.mockResolvedValue({ ok: false, reason });
      let rendered: unknown;
      await expect(
        (async () => {
          rendered = await Page({
            params: Promise.resolve({ locale: 'en', wsId: 'internal' }),
            searchParams: Promise.resolve({}),
          });
        })()
      ).rejects.toThrow('not-found');
      expect(mocks.notFound).toHaveBeenCalledTimes(1);
      expect(rendered).toBeUndefined();
    });

  it('checks access for the requested workspace before rendering', async () => {
    mocks.resolveEdufestStaffAccess.mockResolvedValue({
      ok: false,
      reason: 'not_root',
    });
    await expect(
      Page({
        params: Promise.resolve({ locale: 'en', wsId: 'some-other-ws' }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow('not-found');
    expect(mocks.resolveEdufestStaffAccess).toHaveBeenCalledWith(
      'some-other-ws'
    );
  });

  it('renders every demo with its owner, blocker, fallback and evidence for staff', async () => {
    mocks.resolveEdufestStaffAccess.mockResolvedValue({
      ok: true,
      userId: 'staff-user',
    });
    const html = await renderPage();
    expect(mocks.notFound).not.toHaveBeenCalled();
    for (const text of STAFF_ONLY)
      expect(html).toContain(
        text.replaceAll('&', '&amp;').replaceAll("'", '&#x27;')
      );
    for (const item of EDUFEST_READINESS)
      expect(html).toContain(`data-readiness-id="${item.id}"`);
  });

  it('filters by status from the query string', async () => {
    mocks.resolveEdufestStaffAccess.mockResolvedValue({
      ok: true,
      userId: 'staff-user',
    });
    const html = await renderPage('pending_fix');
    const pending = EDUFEST_READINESS.filter((i) => i.status === 'pending_fix');
    const ids = [...html.matchAll(/data-readiness-id="([^"]+)"/g)].map(
      (match) => match[1]
    );
    expect(ids.sort()).toEqual(pending.map((item) => item.id).sort());
  });
});
