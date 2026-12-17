import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('./actions', () => ({ fetchWorkspaces: vi.fn() }));
vi.mock('@tuturuuu/ui/custom/workspace-select', () => ({
  WorkspaceSelect: () => null,
}));
vi.mock('@/constants/common', () => ({ TTR_URL: 'https://web.test' }));

import { matchesNavigationTarget } from '@tuturuuu/ui/custom/nav-link-matching';
import { getNavigationLinks } from './navigation';
import { workspaceLandingPath } from './workspace-select';

const WS = '00000000-0000-4000-8000-000000000001';

function isActive(
  link: Awaited<ReturnType<typeof getNavigationLinks>>[number] | undefined,
  path: string
) {
  return [link?.href, ...(link?.aliases ?? [])].some(
    (target) =>
      target && matchesNavigationTarget(path, target, link?.matchExact)
  );
}

describe('Docs navigation', () => {
  it('keeps Docs active when a personal workspace is addressed by its id', async () => {
    const [docs] = await getNavigationLinks({
      personalOrWsId: 'personal',
      wsId: WS,
    });
    expect(isActive(docs, '/personal/doc-1')).toBe(true);
    expect(isActive(docs, `/${WS}`)).toBe(true);
    expect(isActive(docs, `/${WS}/doc-1`)).toBe(true);
    expect(isActive(docs, '/other')).toBe(false);
  });

  it('adds no alias when the slug is the workspace id', async () => {
    const [docs] = await getNavigationLinks({ personalOrWsId: WS, wsId: WS });
    expect(docs?.aliases).toBeUndefined();
    expect(isActive(docs, `/${WS}/doc-1`)).toBe(true);
  });

  it('switches workspaces onto the target document list', () => {
    expect(workspaceLandingPath({ nextSlug: 'acme' })).toBe('/acme');
  });
});
