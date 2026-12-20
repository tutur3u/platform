// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { AnchorHTMLAttributes } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import enMessages from '../../../../../../../messages/en.json';
import { WikiPageEditor } from './wiki-page-editor';
import { WikiGuardedLink, WikiSpaceTree } from './wiki-space-tree';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mocks.push,
    refresh: mocks.refresh,
  }),
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    onClick,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) {
          event.preventDefault();
          mocks.push(href);
        }
      }}
    >
      {children}
    </a>
  ),
}));

vi.mock('@tuturuuu/ui/wiki/wiki-markdown-editor', () => ({
  WikiMarkdownEditor: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (next: string) => void;
  }) => (
    <textarea
      data-testid="wiki-editor-body"
      onChange={(event) => onChange(event.target.value)}
      value={value}
    />
  ),
}));

vi.mock('@tuturuuu/ui/wiki/wiki-template-picker', () => ({
  WikiTemplatePicker: () => null,
}));

vi.mock('./wiki-queries', async (load) => {
  const actual = await load<typeof import('./wiki-queries')>();
  return {
    ...actual,
    wikiClient: () => ({
      reorderPages: vi.fn(),
      archivePage: vi.fn(),
      uploadAsset: vi.fn(),
      search: vi.fn(),
    }),
  };
});

const PAGES = [
  { id: 'p-1', path: 'alpha', title: 'Alpha', position: 1000, revision: 1 },
  { id: 'p-2', path: 'beta', title: 'Beta', position: 2000, revision: 1 },
];

function renderWebEditor(
  initial: {
    path: string;
    title: string;
    body: string;
    revision: number;
  } | null
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <NextIntlClientProvider locale="en" messages={enMessages}>
      <QueryClientProvider client={queryClient}>
        <aside>
          <WikiGuardedLink href="/ws-1/wiki/handbook">Handbook</WikiGuardedLink>
          <WikiSpaceTree
            activePath="alpha"
            canEdit
            pages={PAGES}
            spaceSlug="handbook"
            ws="ws-1"
            wsId="ws-1"
          />
        </aside>
        <WikiPageEditor
          existingPaths={['alpha', 'beta']}
          initial={initial}
          spaceSlug="handbook"
          ws="ws-1"
          wsId="ws-1"
        />
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe('Wiki unsaved editor navigation guard (Web client)', () => {
  it('blocks dirty tree navigation on cancel and navigates on discard', async () => {
    renderWebEditor({
      path: 'alpha',
      title: 'Alpha',
      body: 'Initial body',
      revision: 1,
    });

    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: 'Alpha updated' } });

    const betaLink = screen.getByRole('link', { name: 'Beta' });
    fireEvent.click(betaLink);

    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(titleInput.value).toBe('Alpha updated');
    expect(mocks.push).not.toHaveBeenCalled();

    fireEvent.click(betaLink);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mocks.push).toHaveBeenCalledWith('/ws-1/wiki/handbook/beta');
  });

  it('guards dirty space link clicks and allows clean navigation immediately', async () => {
    renderWebEditor(null);

    const betaLink = screen.getByRole('link', { name: 'Beta' });
    fireEvent.click(betaLink);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mocks.push).toHaveBeenCalledWith('/ws-1/wiki/handbook/beta');

    mocks.push.mockClear();
    fireEvent.change(screen.getByTestId('wiki-editor-body'), {
      target: { value: 'Draft text' },
    });

    const spaceLink = screen.getByRole('link', { name: 'Handbook' });
    fireEvent.click(spaceLink);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(mocks.push).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(mocks.push).toHaveBeenCalledWith('/ws-1/wiki/handbook');
  });

  it('guards tree Move and Archive on the active dirty page in Web client', async () => {
    renderWebEditor({
      path: 'alpha',
      title: 'Alpha',
      body: 'Initial body',
      revision: 1,
    });

    const titleInput = screen.getByLabelText('Title') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: 'Alpha Web draft' } });

    const openAlphaMenu = () => {
      if (screen.queryByRole('menu')) return;
      fireEvent.keyDown(
        screen.getByRole('button', { name: 'More actions for Alpha' }),
        { key: 'Enter' }
      );
    };

    openAlphaMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    expect(await screen.findByText('Discard unsaved changes?')).toBeTruthy();
    expect(screen.queryByText('Archive Alpha?')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(titleInput.value).toBe('Alpha Web draft');
    expect(screen.queryByText('Archive Alpha?')).toBeNull();

    openAlphaMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    expect(await screen.findByText('Discard unsaved changes?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(await screen.findByText('Archive Alpha?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    openAlphaMenu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move to…' }));
    expect(await screen.findByText('Discard unsaved changes?')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
