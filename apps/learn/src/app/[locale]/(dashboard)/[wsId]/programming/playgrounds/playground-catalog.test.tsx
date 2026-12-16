import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PlaygroundIndex } from '@tuturuuu/types/primitives/playgrounds';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../../messages/en.json';
import { PlaygroundCatalog } from './playground-catalog';

vi.mock('@tuturuuu/internal-api/playgrounds', () => ({
  createHostedPlayground: vi.fn(),
  listHostedPlaygrounds: vi.fn(),
}));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  useRouter: () => ({ push: vi.fn() }),
}));

const t = messages.programmingPlayground;
const project = (
  id: string,
  name: string,
  language: string,
  archivedAt: string | null = null
) => ({ id, name, language, archivedAt }) as PlaygroundIndex['projects'][0];

function renderCatalog(projects: PlaygroundIndex['projects']) {
  const initial = {
    actorId: 'actor',
    allowed: true,
    languages: ['python', 'cpp'],
    projects,
  } as unknown as PlaygroundIndex;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <PlaygroundCatalog wsId="ws" initial={initial} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

const section = (title: string) =>
  screen.getByRole('heading', { name: title }).closest('section')!;

afterEach(() => {
  cleanup();
});

it('lists recent playgrounds, then archived ones that still open', () => {
  renderCatalog([
    project('a', 'Sorting', 'python'),
    project('b', 'Graphs', 'cpp', '2026-12-01T00:00:00Z'),
  ]);
  expect(section(t.recentPlaygrounds).textContent).toContain('Sorting');
  expect(section(t.recentPlaygrounds).textContent).not.toContain('Graphs');
  expect(
    screen.getByRole('link', { name: /Graphs/ }).getAttribute('href')
  ).toBe('/ws/programming/playgrounds/b');
  const headings = screen
    .getAllByRole('heading', { level: 2 })
    .map((heading) => heading.textContent);
  expect(headings.indexOf(t.recentPlaygrounds)).toBeLessThan(
    headings.indexOf(t.archivedPlaygrounds)
  );
});

it('searches recent and archived playgrounds by name or language', () => {
  renderCatalog([
    project('a', 'Sorting', 'python'),
    project('b', 'Graphs', 'cpp', '2026-12-01T00:00:00Z'),
  ]);
  const search = screen.getByRole('searchbox', { name: t.searchPlaygrounds });
  fireEvent.change(search, { target: { value: 'cpp' } });
  expect(screen.queryByText('Sorting')).toBeNull();
  expect(section(t.archivedPlaygrounds).textContent).toContain('Graphs');
  fireEvent.change(search, { target: { value: 'sort' } });
  expect(
    screen.queryByRole('heading', { name: t.archivedPlaygrounds })
  ).toBeNull();
  fireEvent.change(search, { target: { value: 'nothing' } });
  expect(screen.getByRole('status').textContent).toBe(t.noMatchingPlaygrounds);
});

it('shows the empty state without a search when there are no playgrounds', () => {
  renderCatalog([]);
  expect(screen.getByText(t.empty)).toBeTruthy();
  expect(screen.queryByRole('searchbox')).toBeNull();
});
