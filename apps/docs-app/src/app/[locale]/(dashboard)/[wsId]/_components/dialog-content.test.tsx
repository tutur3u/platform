// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { Dialog } from '@tuturuuu/ui/dialog';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../../../../messages/en.json';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  push: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  createWorkspaceDocument: mocks.create,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: mocks.toastError },
}));
vi.mock('@/i18n/routing', () => ({ useRouter: () => ({ push: mocks.push }) }));

import DocumentDialog from './dialog-content';

const { documents, 'ws-documents': dialog } = en;
const messages = { ...en, common: { processing: 'Processing...' } };

const nameField = () =>
  screen.getByLabelText<HTMLInputElement>(documents['document-name']);
const createButton = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: dialog.create });
const waitingButton = () =>
  screen.getByRole<HTMLButtonElement>('button', {
    name: messages.common.processing,
  });

function submit(name: string) {
  fireEvent.change(nameField(), { target: { value: name } });
  fireEvent.click(createButton());
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <Dialog open>
          <DocumentDialog wsId="ws-1" />
        </Dialog>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([
  { error: new Error('Forbidden'), failure: 'a refused request' },
  { error: new TypeError('Failed to fetch'), failure: 'a network failure' },
])(
  'shows the error and allows another try after $failure',
  async ({ error }) => {
    mocks.create.mockRejectedValueOnce(error);
    submit('Plan');

    await waitFor(() => expect(createButton().disabled).toBe(false));
    expect(mocks.toastError.mock.calls).toEqual([
      [documents['create-document-error']],
    ]);
    expect(nameField().disabled).toBe(false);
    expect(nameField().value).toBe('Plan');
    expect(mocks.push).not.toHaveBeenCalled();

    mocks.create.mockResolvedValueOnce({ id: 'doc-1' });
    fireEvent.click(createButton());

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/ws-1/doc-1'));
    expect(mocks.create.mock.calls).toEqual([
      ['ws-1', { name: 'Plan' }],
      ['ws-1', { name: 'Plan' }],
    ]);
    expect(mocks.toastError).toHaveBeenCalledTimes(1);
  }
);

it('stays locked until the new document opens', async () => {
  let finish = (_: { id: string }) => {};
  mocks.create.mockReturnValueOnce(
    new Promise<{ id: string }>((resolve) => {
      finish = resolve;
    })
  );
  submit('Plan');

  await waitFor(() => expect(waitingButton().disabled).toBe(true));
  expect(mocks.push).not.toHaveBeenCalled();
  finish({ id: 'doc-1' });

  await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/ws-1/doc-1'));
  expect(waitingButton().disabled).toBe(true);
  expect(mocks.toastError).not.toHaveBeenCalled();
});
