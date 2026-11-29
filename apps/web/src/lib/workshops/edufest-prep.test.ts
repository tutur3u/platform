import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const access = vi.hoisted(() => ({
  loadWikiWorkspaceViewer: vi.fn(),
  loadWikiSpaceForViewer: vi.fn(),
}));
const pages = vi.hoisted(() => ({
  listWikiPages: vi.fn(),
  getWikiPage: vi.fn(),
}));
vi.mock('@/lib/wiki/access', () => access);
vi.mock('@/lib/wiki/pages', () => pages);

import {
  EDUFEST_PREP_SPACE_SLUG,
  edufestPrepHref,
  edufestPrepLoginHref,
  loadEdufestPrepView,
} from './edufest-prep';

const SECRET_TITLE = 'Fallback plan: Meet outage script';
const SECRET_BODY = '## Owner\nInternal fallback steps';

const space = {
  id: 'space-1',
  ws_id: '00000000-0000-0000-0000-000000000000',
  slug: EDUFEST_PREP_SPACE_SLUG,
  title: 'EduFest 2026 Workshop',
  visibility: 'workspace',
};
const summaries = [
  {
    id: 'p1',
    path: 'overview',
    title: 'Overview',
    icon: null,
    position: 0,
    revision: 1,
    excerpt: '',
    updated_at: '2026-11-29T00:00:00Z',
  },
  {
    id: 'p2',
    path: 'fallbacks',
    title: SECRET_TITLE,
    icon: null,
    position: 1,
    revision: 3,
    excerpt: 'Internal fallback steps',
    updated_at: '2026-11-29T00:00:00Z',
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  access.loadWikiWorkspaceViewer.mockResolvedValue({
    userId: 'user-1',
    workspaceMember: false,
    canManageDocuments: false,
  });
});

describe('loadEdufestPrepView', () => {
  it('asks signed-out visitors to sign in without touching the wiki', async () => {
    const view = await loadEdufestPrepView({ userId: null, path: '' });
    expect(view).toEqual({ state: 'signed-out' });
    expect(access.loadWikiWorkspaceViewer).not.toHaveBeenCalled();
    expect(pages.listWikiPages).not.toHaveBeenCalled();
  });

  it('gives a signed-in non-member no page titles or bodies', async () => {
    access.loadWikiSpaceForViewer.mockResolvedValue(null);
    pages.listWikiPages.mockResolvedValue(summaries);

    const view = await loadEdufestPrepView({
      userId: 'user-1',
      path: 'fallbacks',
    });

    expect(view).toEqual({ state: 'no-access' });
    expect(pages.listWikiPages).not.toHaveBeenCalled();
    expect(pages.getWikiPage).not.toHaveBeenCalled();
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain(SECRET_TITLE);
    expect(serialized).not.toContain('Internal fallback');
    expect(serialized).not.toContain(SECRET_BODY);
    expect(access.loadWikiSpaceForViewer).toHaveBeenCalledWith(
      expect.objectContaining({
        wsId: '00000000-0000-0000-0000-000000000000',
        slug: EDUFEST_PREP_SPACE_SLUG,
      })
    );
  });

  it('renders the first page for a member with tree, toc and neighbours', async () => {
    access.loadWikiSpaceForViewer.mockResolvedValue({
      space,
      access: { canRead: true, canEdit: false, canManage: false },
    });
    pages.listWikiPages.mockResolvedValue(summaries);
    pages.getWikiPage.mockResolvedValue({
      page: {
        ...summaries[0],
        space_id: 'space-1',
        body_md: '# Overview\n\n## Goals\n\nText',
        created_at: '2026-11-29T00:00:00Z',
      },
    });

    const view = await loadEdufestPrepView({ userId: 'user-1', path: '' });

    expect(view.state).toBe('page');
    if (view.state !== 'page') return;
    expect(pages.getWikiPage).toHaveBeenCalledWith('space-1', 'overview');
    expect(view.tree.map((node) => node.path)).toEqual([
      'overview',
      'fallbacks',
    ]);
    expect(view.toc.map((heading) => heading.text)).toEqual(['Goals']);
    expect(view.previous).toBeNull();
    expect(view.next?.path).toBe('fallbacks');
  });

  it('reports a missing path only to readers', async () => {
    access.loadWikiSpaceForViewer.mockResolvedValue({
      space,
      access: { canRead: true, canEdit: false, canManage: false },
    });
    pages.listWikiPages.mockResolvedValue(summaries);
    pages.getWikiPage.mockResolvedValue(null);
    const view = await loadEdufestPrepView({ userId: 'user-1', path: 'nope' });
    expect(view.state).toBe('not-found');
  });

  it('builds a login link that returns to the same page', () => {
    expect(edufestPrepLoginHref('run-of-show')).toBe(
      '/login?nextUrl=%2Fworkshops%2Fedufest-2026%2Fprep%2Frun-of-show'
    );
  });

  it('builds locale-less reader links so the viewer language comes from the locale middleware', () => {
    expect(edufestPrepHref('')).toBe('/workshops/edufest-2026/prep');
    expect(edufestPrepHref('overview/walkthroughs/walkthrough-s3')).toBe(
      '/workshops/edufest-2026/prep/overview/walkthroughs/walkthrough-s3'
    );
    for (const href of [
      edufestPrepHref('overview'),
      edufestPrepLoginHref('overview'),
    ])
      expect(decodeURIComponent(href)).not.toMatch(/\/(en|vi)\//);
  });
});
