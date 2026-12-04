// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { act } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocsHome } from './docs-home';
import { MESSAGES, qaDoc } from './docs-test-harness';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => '/personal/documents',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@tuturuuu/internal-api/documents', () => ({
  listWorkspaceDocuments: vi.fn(() => new Promise(() => {})),
  deleteWorkspaceDocument: vi.fn(),
  updateWorkspaceDocument: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  createWorkspaceDocument: vi.fn(),
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

// 17:30 on 4 December in UTC is 00:30 on 5 December in Ho Chi Minh City.
const SERVER_NOW = Date.parse('2026-12-04T17:30:00Z');
const DOCS = [
  qaDoc('late', { name: 'QA late edit', updated_at: '2026-12-04T16:00:00Z' }),
  qaDoc('meet', {
    name: 'Untitled meeting',
    source: 'meeting',
    created_at: '2026-12-04T07:02:00Z',
    updated_at: '2026-11-20T09:00:00Z',
  }),
];

/** The provider zone is the server's, which Next serializes to the client. */
function tree() {
  return (
    <NextIntlClientProvider locale="en" messages={MESSAGES.en} timeZone="UTC">
      <QueryClientProvider client={new QueryClient()}>
        <DocsHome
          wsId="ws-qa"
          routeWsId="personal"
          personal
          now={SERVER_NOW}
          initial={{ search: '', documents: DOCS, total: DOCS.length }}
        />
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
}

function readList(root: ParentNode) {
  return {
    groups: [...root.querySelectorAll('section h2')].map((h) => h.textContent),
    titles: [...root.querySelectorAll('[data-docs-item]')].map(
      (link) => link.textContent
    ),
  };
}

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const originalTz = process.env.TZ;
let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  process.env.TZ = originalTz;
  vi.restoreAllMocks();
});

describe('DocsHome hydration', () => {
  it('hydrates server HTML from a UTC server in a UTC+7 browser', async () => {
    process.env.TZ = 'UTC';
    vi.spyOn(Date, 'now').mockReturnValue(SERVER_NOW);
    const html = renderToString(tree());

    // The browser sits seven hours ahead and its clock reads a little later.
    process.env.TZ = 'Asia/Ho_Chi_Minh';
    vi.spyOn(Date, 'now').mockReturnValue(SERVER_NOW + 4_000);
    expect(new Date(SERVER_NOW).getDate()).toBe(5);

    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.append(container);
    const server = readList(container);

    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args) => {
      errors.push(args.map(String).join(' '));
    });
    await act(async () => {
      root = hydrateRoot(container, tree(), {
        onRecoverableError: (error) => errors.push(String(error)),
      });
    });

    expect(errors).toEqual([]);
    expect(server).toEqual({
      groups: ['Today', 'Earlier'],
      titles: ['QA late edit', 'Meeting · Dec 4, 2026, 7:02 AM'],
    });
    expect(readList(container)).toEqual(server);
  });
});
