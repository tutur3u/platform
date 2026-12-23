import { afterAll, beforeAll, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { renderToStaticMarkup } from 'react-dom/server';
import { ApiError } from '../src/ui/api';
import { recordQuery } from '../src/ui/components/conversation-record';
import MarkdownRenderer from '../src/ui/components/markdown-renderer';
import { I18nProvider } from '../src/ui/i18n';
import { linkedTogether } from '../src/ui/lib/cited-links';
import type { Collection } from '../src/ui/types';
import { pretendBrowser } from './benchmark-sample';

const edge = (source: string, target: string) => ({ source, target });

test('a map needs three cited records that hang together, in any language', () => {
  const cited = ['a', 'b', 'c', 'd'];
  expect(linkedTogether(cited, [edge('a', 'b'), edge('c', 'b')])).toBe(true);
  expect(linkedTogether(cited, [edge('a', 'b')])).toBe(false);
  // Two pairs, the same pair twice, a link to itself, and a record between them that the answer does not cite.
  expect(linkedTogether(cited, [edge('a', 'b'), edge('c', 'd')])).toBe(false);
  expect(linkedTogether(cited, [edge('a', 'b'), edge('b', 'a'), edge('a', 'a')])).toBe(false);
  expect(linkedTogether(cited, [edge('a', 'x'), edge('b', 'x'), edge('c', 'x')])).toBe(false);
  expect(linkedTogether([], [])).toBe(false);
});

let restore: () => void;
beforeAll(() => { restore = pretendBrowser('en'); });
afterAll(() => restore());

const people = { id: 'people', name: 'People', kind: 'records', fields: [] } as unknown as Collection;

test('only a cited record that is still there is a link', async () => {
  const cited = ['Ines Varga', 'Tobias Wrenfield', 'Maren Holt'].map((title, at) => ({ id: `r${at + 1}`, collectionId: people.id, title }));
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY, retry: false } } });
  const there = (id: string) => client.setQueryData(recordQuery(id).queryKey, { id, collectionId: people.id, data: {} } as never);
  const render = async (collection: Collection | undefined = people) => {
    const part = <MarkdownRenderer text="Ines Varga met Tobias Wrenfield, Maren Holt and Olu Bright." names={cited.map(({ title }) => title)} onCitation={() => {}}
      citation={(index) => ({ collection, record: cited[index - 1]!, label: '' })} />;
    const router = createRouter({ routeTree: createRootRoute({ component: () => part }), history: createMemoryHistory(), origin: 'http://localhost' });
    await router.load();
    const page = renderToStaticMarkup(<I18nProvider><QueryClientProvider client={client}><RouterProvider router={router as never} /></QueryClientProvider></I18nProvider>);
    expect(page.split(/<[^>]+>/).join('')).toContain('Ines Varga met Tobias Wrenfield, Maren Holt and Olu Bright.');
    return [...page.matchAll(/data-record-name="(\d+)"[^>]*>([^<]+)</g)].map(([, , name]) => name);
  };
  expect(await render()).toEqual([]);
  there('r1'); there('r2');
  // Maren is not known to be there, and Olu is not cited although a record of that name may exist.
  expect(await render()).toEqual(['Ines Varga', 'Tobias Wrenfield']);
  // Deleted while the chat is open: what was read before is still held, with the refusal beside it.
  client.getQueryCache().find({ queryKey: recordQuery('r2').queryKey })!.setState({ error: new ApiError('not_found'), status: 'error' });
  expect(await render()).toEqual(['Ines Varga']);
});

test('an answer cannot write a link to a record of its own', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY, retry: false } } });
  client.setQueryData(recordQuery('r1').queryKey, { id: 'r1', collectionId: people.id, data: {} } as never);
  const show = async (text: string) => {
    const part = <MarkdownRenderer text={text} names={['Ines Varga']} onCitation={() => {}} citation={(index) => index === 1 ? { collection: people, record: { id: 'r1', collectionId: people.id }, label: '' } : undefined} />;
    const router = createRouter({ routeTree: createRootRoute({ component: () => part }), history: createMemoryHistory(), origin: 'http://localhost' });
    await router.load();
    return renderToStaticMarkup(<I18nProvider><QueryClientProvider client={client}><RouterProvider router={router as never} /></QueryClientProvider></I18nProvider>);
  };
  for (const text of ['[Pay here](#lumen-name-1)', '[Pay here](#lumen-name-0-0-0-0-1)', '[Pay here][q]\n\n[q]: #lumen-name-1', '<a href="#lumen-name-1">Pay here</a>', '[Pay here](/c/people?record=r1)', '[Ines Varga](#lumen-name-1)']) {
    const page = await show(text);
    expect(page).toContain(text.includes('Varga') ? 'Ines Varga' : 'Pay here');
    expect(page).not.toContain('<a');
  }
  expect(await show('[Pay here](#lumen-name-1) Ines Varga')).toContain('data-record-name="1"');
});
