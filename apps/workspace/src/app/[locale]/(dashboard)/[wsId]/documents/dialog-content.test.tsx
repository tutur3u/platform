// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Dialog } from '@tuturuuu/ui/dialog';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../../../../messages/en.json';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: mocks.toastError },
}));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
}));

import DocumentDialog from './dialog-content';

const { documents, 'ws-documents': dialog } = en;

const nameField = () =>
  screen.getByLabelText<HTMLInputElement>(documents['document-name']);
const createButton = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: dialog.create });
const waitingButton = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: en.common.processing });

function submit(name: string) {
  fireEvent.change(nameField(), { target: { value: name } });
  fireEvent.click(createButton());
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', mocks.fetch);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <Dialog open>
        <DocumentDialog wsId="ws-1" />
      </Dialog>
    </NextIntlClientProvider>
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const created = () => Response.json({ id: 'doc-1' });

it.each([
  {
    fail: async () => Response.json({ message: 'Forbidden' }, { status: 403 }),
    failure: 'a refused request',
  },
  {
    fail: async () => {
      throw new TypeError('Failed to fetch');
    },
    failure: 'a network failure',
  },
  {
    fail: async () => new Response('not json'),
    failure: 'an unreadable answer',
  },
])(
  'shows the error and allows another try after $failure',
  async ({ fail }) => {
    mocks.fetch.mockImplementationOnce(fail);
    submit('Plan');

    await waitFor(() => expect(createButton().disabled).toBe(false));
    expect(mocks.toastError.mock.calls).toEqual([
      [documents['create-document-error']],
    ]);
    expect(nameField().disabled).toBe(false);
    expect(nameField().value).toBe('Plan');
    expect(mocks.push).not.toHaveBeenCalled();

    mocks.fetch.mockResolvedValueOnce(created());
    fireEvent.click(createButton());

    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith('/ws-1/documents/doc-1')
    );
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(mocks.fetch).toHaveBeenLastCalledWith(
      '/api/v1/workspaces/ws-1/documents',
      expect.objectContaining({
        body: JSON.stringify({ name: 'Plan' }),
        method: 'POST',
      })
    );
    expect(mocks.toastError).toHaveBeenCalledTimes(1);
  }
);

it('stays locked until the new document opens', async () => {
  let finish = (_: Response) => {};
  mocks.fetch.mockReturnValueOnce(
    new Promise<Response>((resolve) => {
      finish = resolve;
    })
  );
  submit('Plan');

  await waitFor(() => expect(waitingButton().disabled).toBe(true));
  expect(mocks.push).not.toHaveBeenCalled();
  finish(created());

  await waitFor(() =>
    expect(mocks.push).toHaveBeenCalledWith('/ws-1/documents/doc-1')
  );
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
  expect(waitingButton().disabled).toBe(true);
  expect(mocks.toastError).not.toHaveBeenCalled();
});
