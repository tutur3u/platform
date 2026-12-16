// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { createContext, type ReactNode, useContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProgrammingResourcePicker } from './programming-resource-picker';

const mocks = vi.hoisted(() => ({ readProjects: vi.fn() }));
const Change = createContext<(value: string) => void>(() => undefined);

vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));
vi.mock('@tuturuuu/internal-api/programming', () => ({
  listProgrammingProblems: vi.fn(),
}));
vi.mock('../lib/programming-catalog', () => ({
  readMeetingProjects: mocks.readProjects,
}));
vi.mock('../stage-layout/activity-select', () => ({
  ActivitySelect: ({
    children,
    onValueChange,
  }: {
    children: ReactNode;
    onValueChange: (value: string) => void;
  }) => <Change.Provider value={onValueChange}>{children}</Change.Provider>,
}));
vi.mock('@tuturuuu/ui/select', () => ({
  SelectContent: ({ children }: { children: ReactNode }) => (
    <div role="listbox">{children}</div>
  ),
  SelectGroup: ({ children }: { children: ReactNode }) => (
    <section>{children}</section>
  ),
  SelectLabel: ({ children }: { children: ReactNode }) => <h3>{children}</h3>,
  SelectItem: function Item({
    children,
    value,
  }: {
    children: ReactNode;
    value: string;
  }) {
    const change = useContext(Change);
    return (
      <button type="button" role="option" onClick={() => change(value)}>
        {children}
      </button>
    );
  },
  SelectSeparator: () => <hr />,
  SelectTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  SelectValue: () => null,
}));

const project = (
  id: string,
  language: string,
  archivedAt: string | null = null
) => ({ id, name: `${id} playground`, language, archivedAt });

function renderPicker(onSelect = vi.fn()) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProgrammingResourcePicker
        wsId="ws"
        accountId="actor"
        kind="playground"
        id=""
        onSelect={onSelect}
      />
    </QueryClientProvider>
  );
  return onSelect;
}

describe('ProgrammingResourcePicker', () => {
  beforeEach(() => {
    mocks.readProjects.mockReset();
  });
  afterEach(() => {
    cleanup();
  });

  it('lists recent playgrounds before archived ones', async () => {
    mocks.readProjects.mockResolvedValue({
      actorId: 'actor',
      projects: [
        project('recent', 'python'),
        project('old', 'cpp', '2026-12-01T00:00:00Z'),
      ],
    });
    renderPicker();
    const recent = (await screen.findByText('recentPlaygrounds')).closest(
      'section'
    )!;
    const archived = screen
      .getByText('archivedPlaygrounds')
      .closest('section')!;
    expect(within(recent).getByText('recent playground')).toBeTruthy();
    expect(within(recent).queryByText('old playground')).toBeNull();
    expect(within(archived).getByText('old playground')).toBeTruthy();
    expect(
      screen.getAllByRole('option').map((option) => option.textContent)
    ).toEqual(['newPlayground', 'recent playground', 'old playground']);
  });

  it('opens an archived playground with its language', async () => {
    mocks.readProjects.mockResolvedValue({
      actorId: 'actor',
      projects: [project('old', 'cpp', '2026-12-01T00:00:00Z')],
    });
    const onSelect = renderPicker();
    fireEvent.click(await screen.findByText('old playground'));
    expect(onSelect).toHaveBeenCalledWith('old', 'cpp');
  });

  it('omits the archived section when nothing is archived', async () => {
    mocks.readProjects.mockResolvedValue({
      actorId: 'actor',
      projects: [project('recent', 'python')],
    });
    renderPicker();
    await screen.findByText('recentPlaygrounds');
    expect(screen.queryByText('archivedPlaygrounds')).toBeNull();
  });
});
