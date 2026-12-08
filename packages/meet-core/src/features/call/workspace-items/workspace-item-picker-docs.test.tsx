// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api';
import { Dialog } from '@tuturuuu/ui/dialog';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import enMessages from '../../../../../../apps/meet/messages/en.json';
import { WorkspaceItemPicker } from './workspace-item-picker';

vi.mock('./constants', () => ({ WORKSPACE_ITEM_DOCS_ENABLED: true }));
const listMeetWorkspaceItems = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api/meet-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listMeetWorkspaceItems,
}));

afterEach(cleanup);

it('offers Docs once its switch is on, unless the route says it is off', async () => {
  let docsOff = false;
  listMeetWorkspaceItems.mockImplementation(
    async (_meetingId: string, { app }: { app: string }) => {
      if (app === 'docs' && docsOff)
        throw new InternalApiError('Off', 503, 'workspace_item_unavailable');
      return { wsId: 'ws', rows: [{ itemId: `${app}-1`, title: 'Plan' }] };
    }
  );
  const renderPicker = () =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NextIntlClientProvider locale="en" messages={enMessages}>
          <Dialog open>
            <WorkspaceItemPicker meetingId="m1" onShared={() => undefined} />
          </Dialog>
        </NextIntlClientProvider>
      </QueryClientProvider>
    );
  renderPicker();
  expect(await screen.findByRole('tab', { name: 'Docs' })).toBeTruthy();
  expect(
    screen
      .getByRole('textbox', { name: 'Search items' })
      .getAttribute('placeholder')
  ).toBe('Search documents');
  cleanup();
  docsOff = true;
  renderPicker();
  await waitFor(() =>
    expect(screen.queryByRole('tab', { name: 'Docs' })).toBeNull()
  );
  expect(screen.getByRole('tab', { name: 'Sheets' })).toBeTruthy();
});
