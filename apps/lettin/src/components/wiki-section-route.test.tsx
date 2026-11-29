// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import Page from '../app/[locale]/[wsId]/wiki/[worldId]/[section]/page';
import { WikiSidebar } from './wiki-sidebar';

vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_HTTP_ERROR_FALLBACK;404');
  },
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@/i18n/navigation', () => ({
  Link: (props: ComponentProps<'a'>) => <a {...props} />,
}));
vi.mock('@tuturuuu/ui/button', () => ({
  Button: () => null,
}));
vi.mock('./world-studio', () => ({
  WorldStudio: () => null,
}));

const wsId = 'workspace';
const worldId = '13c20381-54cd-4563-9c47-c9b499397daf';
const sections = [
  'overview',
  'characters',
  'locations',
  'stories',
  'worlds',
  'timeline',
  'relationships',
  'roles',
  'organizations',
  'lore',
  'pages',
];

function resolveRoute(path: string) {
  const [, routeWorkspace, , routeWorld, section] = new URL(
    path,
    'https://lettin.tuturuuu.com'
  ).pathname.split('/');
  if (
    routeWorkspace === undefined ||
    routeWorld === undefined ||
    section === undefined
  )
    throw new Error(`Malformed test URL: ${path}`);
  const page = Page({
    params: Promise.resolve({
      wsId: routeWorkspace,
      worldId: decodeURIComponent(routeWorld),
      section: decodeURIComponent(section),
    }),
    searchParams: Promise.resolve({ entry: 'linked-entry' }),
  });
  const route = page.props.children;
  return route.type(route.props);
}

describe('Lettin wiki section URLs', () => {
  it('round-trips every canonical sidebar URL through the section page', async () => {
    const container = document.createElement('div');
    container.innerHTML = renderToStaticMarkup(
      <WikiSidebar
        wsId={wsId}
        worldId={worldId}
        entries={[]}
        section="timeline"
        disabled={false}
        onOverview={() => {}}
      />
    );
    const links = [...container.querySelectorAll<HTMLAnchorElement>('nav a')];
    expect(links.map((link) => link.getAttribute('href'))).toEqual(
      sections.map((section) => `/${wsId}/wiki/${worldId}/${section}`)
    );
    expect(
      container.querySelector('a[aria-current="page"]')?.getAttribute('href')
    ).toBe(`/${wsId}/wiki/${worldId}/timeline`);

    for (const [index, link] of links.entries()) {
      expect((await resolveRoute(link.href)).props).toEqual({
        wsId,
        worldId,
        section: sections[index],
        initialEntry: 'linked-entry',
      });
    }
  });

  it.each([
    [worldId, 'unknown'],
    [worldId, 'Overview'],
    [worldId, 'overview%20'],
    [worldId, 'overview%2Fpages'],
    [worldId, ''],
    ['not-a-guid', 'overview'],
    [`${worldId}%2Fother`, 'overview'],
    ['', 'overview'],
  ])('rejects world %s with section %s', async (id, section) => {
    await expect(
      resolveRoute(`/${wsId}/wiki/${id}/${section}`)
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });
});
