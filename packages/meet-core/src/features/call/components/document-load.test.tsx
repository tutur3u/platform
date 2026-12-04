// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import vietnamese from '../../../../../../apps/meet/messages/vi.json';
import { DocumentWorkspace } from './document-workspace';

const api = vi.hoisted(() => ({ get: vi.fn(), list: vi.fn() }));
vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  getMeetDocument: api.get,
  listMeetDocuments: api.list,
  updateMeetDocuments: vi.fn(),
}));
class DocumentSocket extends EventTarget {
  static OPEN = 1;
  static attempts = 0;
  static refusedAttempts = 0;
  readyState = 0;

  constructor() {
    super();
    const refused = ++DocumentSocket.attempts <= DocumentSocket.refusedAttempts;
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      if (refused) {
        this.dispatchEvent(new Event('error'));
      } else {
        this.readyState = DocumentSocket.OPEN;
        this.dispatchEvent(new Event('open'));
      }
    });
  }

  send() {}

  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }
}

vi.mock('@tuturuuu/ui/text-editor/editor', () => ({
  RichTextEditor: () => <div data-testid="document-editor" />,
}));

beforeEach(() => {
  DocumentSocket.attempts = 0;
  DocumentSocket.refusedAttempts = 0;
  vi.stubGlobal('WebSocket', DocumentSocket);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const initial = {
  documentId: 'fixture-id',
  revision: 0,
  endpoint: 'wss://meet.example.invalid',
  token: 'fixture-ticket',
  role: 'editor',
  state: [],
  user: { id: 'fixture-user', user_metadata: { display_name: 'Guest' } },
};

function workspace(
  onRequestAccess?: () => Promise<unknown>,
  locale: 'en' | 'vi' = 'en'
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retryDelay: 0, gcTime: Infinity } },
  });
  api.list.mockResolvedValue({ tabs: [] });
  const view = (admitted: boolean) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale={locale}
        messages={locale === 'vi' ? vietnamese : messages}
      >
        <TooltipProvider>
          <DocumentWorkspace
            admitted={admitted}
            accountId="fixture-user"
            meetingId="fixture-meeting"
            onRequestAccess={onRequestAccess}
          />
        </TooltipProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return { view };
}

it('waits for admission before starting either request and recovers from a transient join failure', async () => {
  api.get
    .mockRejectedValueOnce(new InternalApiError('fixture', 503))
    .mockResolvedValueOnce(initial);
  const { view } = workspace();
  const { rerender } = render(view(false));
  expect(screen.getByRole('status').textContent).toBe(
    messages.meet.collaboration.connecting
  );
  expect(api.list).not.toHaveBeenCalled();
  expect(api.get).not.toHaveBeenCalled();

  rerender(view(true));
  await screen.findByTestId('document-editor');
  expect(api.get).toHaveBeenCalledTimes(2);
  expect(api.list).toHaveBeenCalledTimes(1);
});

it('shows a permission reason, sends the request once and lets the user retry', async () => {
  const request = vi.fn().mockResolvedValue(undefined);
  api.get
    .mockRejectedValueOnce(new InternalApiError('fixture', 403))
    .mockResolvedValueOnce(initial);
  const { view } = workspace(request);
  render(view(true));
  await screen.findByText(messages.meet.collaboration.unavailable_permission);
  expect(api.get).toHaveBeenCalledTimes(1);
  const action = screen.getByRole<HTMLButtonElement>('button', {
    name: 'Request access',
  });
  fireEvent.click(action);
  await screen.findByText(messages.meet.collaboration.document_request_sent);
  expect(action.disabled).toBe(true);
  expect(request).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await screen.findByTestId('document-editor');
});

it('reports a missing document without asking the host for access', async () => {
  api.get.mockRejectedValue(new InternalApiError('fixture', 404));
  const { view } = workspace(vi.fn());
  render(view(true));
  await screen.findByText(messages.meet.collaboration.unavailable_missing);
  expect(screen.queryByRole('button', { name: 'Request access' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
});

it.each([500, 503])(
  'keeps a terminal HTTP %i in document retry state',
  async (status) => {
    api.get.mockRejectedValue(new InternalApiError('fixture', status));
    const { view } = workspace();
    render(view(true));

    expect(
      await screen.findByText(
        messages.meet.collaboration.unavailable_connection
      )
    ).toBeTruthy();
    expect(api.get).toHaveBeenCalledTimes(3);
    expect(
      screen.queryByRole('button', {
        name: messages.meet.call.panel_reload_action,
      })
    ).toBeNull();

    api.get.mockResolvedValueOnce(initial);
    fireEvent.click(
      screen.getByRole('button', {
        name: messages.meet.collaboration.retry_document,
      })
    );
    expect(await screen.findByTestId('document-editor')).toBeTruthy();
    expect(api.get).toHaveBeenCalledTimes(4);
  }
);

it('retries a ticket request that fails before an HTTP response and offers localized Reload', async () => {
  api.get.mockRejectedValue(new TypeError('Failed to fetch'));
  const { view } = workspace(undefined, 'vi');
  render(view(true));

  expect(
    await screen.findByText(
      vietnamese.meet.collaboration.unavailable_connection
    )
  ).toBeTruthy();
  expect(
    screen.getByRole('button', {
      name: vietnamese.meet.call.panel_reload_action,
    })
  ).toBeTruthy();
  expect(api.get).toHaveBeenCalledTimes(2);
  expect(DocumentSocket.attempts).toBe(0);
});

it('reopens the socket once with a fresh ticket after an initial connection failure', async () => {
  api.get.mockResolvedValue(initial);
  DocumentSocket.refusedAttempts = 1;
  const { view } = workspace();
  render(view(true));

  expect(
    await screen.findByTestId('document-editor', undefined, { timeout: 3000 })
  ).toBeTruthy();
  expect(DocumentSocket.attempts).toBe(2);
  expect(api.get).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('offers localized Reload after both initial WebSocket attempts fail', async () => {
  api.get.mockResolvedValue(initial);
  DocumentSocket.refusedAttempts = Infinity;
  const { view } = workspace(undefined, 'vi');
  render(view(true));

  expect(
    await screen.findByText(
      vietnamese.meet.collaboration.unavailable_connection,
      undefined,
      { timeout: 3000 }
    )
  ).toBeTruthy();
  expect(
    screen.getByRole('button', {
      name: vietnamese.meet.call.panel_reload_action,
    })
  ).toBeTruthy();
  expect(screen.queryByTestId('document-editor')).toBeNull();
  expect(DocumentSocket.attempts).toBe(2);
  expect(api.get).toHaveBeenCalledTimes(2);
});
