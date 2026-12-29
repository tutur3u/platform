import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { CONTACTS_EDUCATION_EXTRAS } from '@/lib/education-extras';
import {
  digest1,
  familiesPath,
  familyRow,
  invoiceId,
  metricId,
  mocks,
  previewItem,
  previewPath,
  readyToPublish,
  releaseInvoiceId,
  renderWithClient,
  wsId,
} from './parent-portal-client.fixtures';
import { ParentPortalTabs } from './parent-portal-tabs';

afterEach(cleanup);

it('shares ordinary items without fetching extra details', async () => {
  expect(CONTACTS_EDUCATION_EXTRAS).toBe(false);
  const invoice = {
    kind: 'invoice',
    source_id: invoiceId,
    amount: '100',
    paid_amount: '0',
    currency: 'VND',
  };
  mocks.json.mockImplementation(async (path: string) => {
    if (path === `${previewPath}/publish`) return { published: 2 };
    if (path !== previewPath) return { families: [familyRow()] };
    return {
      canComment: true,
      canViewInvoices: true,
      items: [
        previewItem({ result: 'Progress', feedback: 'Well done' }),
        previewItem(invoice),
        previewItem({
          ...invoice,
          source_id: releaseInvoiceId,
          release_id: releaseInvoiceId,
          release_state: 'published',
          shared_details: 'edited',
        }),
        previewItem({ kind: 'metric', title: 'Test' }),
      ],
    };
  });

  renderWithClient(<ParentPortalTabs canManage wsId={wsId} />);
  fireEvent.click(await screen.findByRole('button', { name: 'open' }));
  const [report, bill, shared] = await screen.findAllByRole('checkbox');
  expect(screen.getByText('Progress')).toBeTruthy();
  expect(screen.getByText('Well done')).toBeTruthy();
  expect(screen.queryByRole('tab')).toBeNull();
  expect(screen.queryByText('records.show')).toBeNull();
  expect(screen.queryByText('invoice.show')).toBeNull();
  expect(screen.queryByText('invoice.edited')).toBeNull();
  expect(screen.queryByText('comment.add')).toBeNull();
  expect(screen.getByText('withdraw')).toBeTruthy();
  expect((shared as HTMLInputElement).disabled).toBe(true);

  fireEvent.click(report!);
  fireEvent.click(bill!);
  fireEvent.click(await readyToPublish(2));
  await waitFor(() => {
    const publish = mocks.json.mock.calls.find(
      ([path]) => path === `${previewPath}/publish`
    );
    expect(publish && JSON.parse(publish[1].body)).toEqual({
      items: [
        { kind: 'report', id: metricId, digest: digest1 },
        { kind: 'invoice', id: invoiceId, digest: digest1 },
      ],
    });
  });
  expect(mocks.records).not.toHaveBeenCalled();
  expect(mocks.invoice).not.toHaveBeenCalled();
  const allowed = [familiesPath, previewPath, `${previewPath}/publish`];
  for (const [path] of mocks.json.mock.calls) {
    expect(allowed).toContain(path);
  }
});
