import { afterAll, beforeAll, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { listField } from '../src/domain/value-lists';
import { PROFILE_FIELDS } from '../src/mind/profile';
import { ORGANIZATIONS, PROFILES } from '../src/mind/types';
import { ORGANIZATION_FIELDS } from '../src/profile/organizations';
import { FieldInput } from '../src/ui/components/field-input';
import { LinkedList } from '../src/ui/components/linked-list';
import { I18nProvider } from '../src/ui/i18n';
import { linksQuery, titlesQuery } from '../src/ui/queries';
import type { Collection } from '../src/ui/types';
import { pretendBrowser } from './benchmark-sample';

let restore = () => {};
beforeAll(() => { restore = pretendBrowser('en'); });
afterAll(() => restore());

const collection = (id: string, fields = ORGANIZATION_FIELDS) => ({ id, name: 'Any', icon: 'Building2', fields }) as unknown as Collection;
const typed: unknown[] = [];
async function render(part: ReactNode, seed: (client: QueryClient) => void = () => {}) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } } });
  seed(client);
  const router = createRouter({ routeTree: createRootRoute({ component: () => part }), history: createMemoryHistory(), origin: 'http://localhost' });
  await router.load();
  return renderToStaticMarkup(<I18nProvider><QueryClientProvider client={client}><RouterProvider router={router as never} /></QueryClientProvider></I18nProvider>);
}
const input = (key: string, value: string | null, of = collection(ORGANIZATIONS)) => render(<FieldInput id="f" collection={of} field={of.fields.find((field) => field.key === key)!} value={value} required={false} entry="r0" onChange={(next) => typed.push(next)} />);
const rows = (page: string) => [...page.matchAll(/<textarea[^>]*>([^<]*)/g)].map(([, text]) => text);

test('people, projects and other names are edited one by one, also while they are empty', async () => {
  const people = await input('people', '[[Ana Reyes]], lead printer\n[[Trần Bảo]]');
  for (const said of ['aria-label="Key people"', 'Add person', 'Remove Ana Reyes', 'lead printer', 'Remove Trần Bảo']) expect(people).toContain(said);
  expect(await input('people', null)).toContain('Add person');
  expect(await input('projects', '[[Kiln repair]]')).toContain('Remove Kiln repair');
  expect(rows(await input('other_names', 'Fernlight\nFernlight Studio Ltd'))).toEqual(['Fernlight', 'Fernlight Studio Ltd']);
  expect(rows(await input('other_names', null))).toEqual(['']);
  const me = collection(PROFILES, PROFILE_FIELDS);
  expect(await input('people', '[[Cy Marsh]]', me)).toContain('Remove Cy Marsh');
});

test('names with a semicolon between them get a row each, and opening the field saves nothing', async () => {
  expect(rows(await input('other_names', 'Fernlight; Fernlight Ltd ;Lamps\nOld name'))).toEqual(['Fernlight', 'Fernlight Ltd', 'Lamps', 'Old name']);
  expect(typed).toEqual([]);
});

test('every other text keeps its own editor', async () => {
  expect(await input('about', '[[Ana Reyes]]')).not.toContain('Add person');
  expect(await input('people', '[[Ana Reyes]]', collection('default-notes'))).not.toContain('Add person');
  expect([listField(undefined, 'people'), listField(ORGANIZATIONS, 'goals'), listField(PROFILES, 'people')]).toEqual([undefined, undefined, 'people']);
});

test('a chip opens the record its saved link holds, also after that record got a new name', async () => {
  const link = (record: { id: string; title: string } | null, field = 'people') => ({ kind: 'wikilink', field, label: 'Ana Reyes', record: record && { ...record, collectionId: 'default-contacts' } });
  const list = <LinkedList id="x" label="Key people" placeholder="Who" value={'[[Ana Reyes]]\n[[Bo]]'} what="people" place={{ record: 'r0', field: 'people' }} onChange={() => {}} />;
  const opens = async (outgoing: unknown[]) => [...(await render(list, (client) => {
    client.setQueryData(linksQuery('r0').queryKey, { outgoing, incoming: [] } as never);
    client.setQueryData(titlesQuery('Ana Reyes', undefined, 8).queryKey, []);
    client.setQueryData(titlesQuery('Bo', undefined, 8).queryKey, [{ id: 'r3', title: 'Bo', collectionId: 'default-contacts' }]);
  })).matchAll(/record=(r\d)/g)].map(([, id]) => id);
  expect(await opens([link({ id: 'r1', title: 'Ana Holt' })])).toEqual(['r1', 'r3']);
  // A link from another field, or one that leads nowhere, says nothing about this one.
  expect(await opens([link({ id: 'r1', title: 'Ana Holt' }, 'about')])).toEqual(['r3']);
  expect(await opens([link(null)])).toEqual(['r3']);
});
