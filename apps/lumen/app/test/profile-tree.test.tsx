import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { renderToStaticMarkup } from 'react-dom/server';
import { inTree, partsOf } from '../src/profile/tree';
import type { Organization, OrganizationList } from '../src/profile/types';
import { I18nProvider } from '../src/ui/i18n';
import { RecordCards } from '../src/ui/routes/explorer/record-cards';
import { organizationsQuery } from '../src/ui/routes/profile/organization-api';
import { OrganizationsView } from '../src/ui/routes/profile/organizations';
import { pretendBrowser } from './benchmark-sample';

type Item = { id: string; parent: string | null };
const item = (id: string, parent: string | null = null): Item => ({ id, parent });
const tree = (...items: Item[]) => inTree(items, ({ id }) => id, ({ parent }) => parent).map(({ item: { id }, depth }) => `${'-'.repeat(depth)}${id}`);

describe('the order', () => {
  test('has parts right below their whole, and those beside each other as they were', () => {
    expect(tree(item('c', 'b'), item('x'), item('b', 'a'), item('a'), item('d', 'a'), item('y', 'x'))).toEqual(['x', '-y', 'a', '-b', '--c', '-d']);
    expect(tree()).toEqual([]);
  });
  test('has everything once, also what is part of itself, of something else or of each other', () => {
    expect(tree(item('a', 'a'), item('b', 'gone'), item('c', 'd'), item('d', 'c'), item('e', 'd'))).toEqual(['a', 'b', 'c', '-d', '--e']);
    const chain = Array.from({ length: 20_000 }, (_, at) => item(`${at}`, at ? `${at - 1}` : null));
    expect(inTree(chain, ({ id }) => id, ({ parent }) => parent).at(-1)!.depth).toBe(19_999);
  });
  test('knows all parts of one, also deeper ones, and never the one itself', () => {
    const all = [item('a', 'c'), item('b', 'a'), item('c', 'b'), item('d', 'b'), item('e')];
    expect([...partsOf('a', all)].sort()).toEqual(['b', 'c', 'd']);
    expect([...partsOf('e', all)]).toEqual([]);
  });
});

describe('on the page', () => {
  let restore = () => {};
  beforeAll(() => { restore = pretendBrowser('en'); });
  afterAll(() => restore());
  const render = async (part: React.ReactNode, list?: OrganizationList) => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } } });
    if (list) client.setQueryData(organizationsQuery.queryKey, list);
    const router = createRouter({ routeTree: createRootRoute({ component: () => part }), history: createMemoryHistory(), origin: 'http://localhost' });
    await router.load();
    return renderToStaticMarkup(<I18nProvider><QueryClientProvider client={client}><RouterProvider router={router as never} /></QueryClientProvider></I18nProvider>);
  };
  const one = (id: string, name: string, relationship: Organization['relationship'] = 'member', parent: string | null = null, data = {}): Organization => ({ id, name, relationship, parent, data: { name, relationship, parent, ...data } });
  const list = { primary: 'school', current: 'school', project: 'primary' as const, organizations: [one('faculty', 'Faculty of Arts', 'member', 'school', { my_role: 'Lecturer' }), one('press', 'Copper Lane Press', 'partner', 'school'), one('school', 'Northgate School'), one('branch', 'Alder Export', 'client', 'books'), one('books', 'Alder Books', 'client')] };

  test('My profile has parts below their whole, and clients in a list of their own', async () => {
    const page = await render(<OrganizationsView>{null}</OrganizationsView>, list);
    const cards = [...page.matchAll(/<li(?: class="([^"]*)")?><section[^>]*>.*?title="([^"]*)" class="truncate font-semibold[^"]*">/gs)].map(([, indent = '', name]) => `${indent && '-'}${name}`);
    expect(cards).toEqual(['Northgate School', '-Faculty of Arts', 'Copper Lane Press', 'Alder Books', '-Alder Export']);
    expect(page.indexOf('Clients and partners')).toBeGreaterThan(page.indexOf('Faculty of Arts'));
    expect(page.indexOf('Clients and partners')).toBeLessThan(page.indexOf('Copper Lane Press'));
    for (const said of ['Part of Northgate School · Lecturer', 'title="Part of Northgate School"', 'Part of Alder Books']) expect(page).toContain(said);
    // Only an organization of the person can be the primary one.
    expect([...page.matchAll(/aria-label="(?:Make primary|Primary): ([^"]*)"/g)].map(([, name]) => name)).toEqual(['Northgate School', 'Faculty of Arts']);
  });

  test('cards of one column stand in too, and any other list stays as it was', async () => {
    const cards = (depth?: number) => render(<RecordCards rows={['school', 'faculty']} card={(id) => ({ id, title: id, depth: id === 'faculty' ? depth : undefined })} onOpen={() => {}} fill={false} label="x" />);
    expect((await cards(1)).match(/max-sm:ml-5/g)).toHaveLength(1);
    expect((await cards(9)).match(/max-sm:ml-14/g)).toHaveLength(1);
    expect(await cards()).not.toContain('max-sm:ml-');
  });
});
