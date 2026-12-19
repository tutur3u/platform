// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../messages/en.json';
import DocumentShareDialog from './document-share-dialog';

vi.mock('qrcode.react', () => ({ QRCodeCanvas: () => null }));

afterEach(cleanup);

const docs = en['docs-app'];

function renderDialog(isPublic: boolean, onUpdateVisibility = vi.fn()) {
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <DocumentShareDialog
        isOpen
        onClose={() => {}}
        documentId="d1"
        isPublic={isPublic}
        onUpdateVisibility={onUpdateVisibility}
      />
    </NextIntlClientProvider>
  );
  return onUpdateVisibility;
}

const option = (name: string) => screen.getByRole('radio', { name });

it('marks only the current setting as selected and describes it', () => {
  renderDialog(false);

  expect(option(docs.visibility_private).getAttribute('aria-checked')).toBe(
    'true'
  );
  expect(option(docs.visibility_public).getAttribute('aria-checked')).toBe(
    'false'
  );
  expect(screen.getByText(docs.share_private_hint)).toBeTruthy();
  expect(screen.queryByText(docs.share_public_hint)).toBe(null);
});

it('describes the public setting when the document is public', () => {
  renderDialog(true);

  expect(option(docs.visibility_public).getAttribute('aria-checked')).toBe(
    'true'
  );
  expect(screen.getByText(docs.share_public_hint)).toBeTruthy();
});

it('saves the other setting when it is chosen, and nothing for the current one', () => {
  const save = renderDialog(false, vi.fn().mockResolvedValue(undefined));

  fireEvent.click(option(docs.visibility_private));
  expect(save).not.toHaveBeenCalled();

  fireEvent.click(option(docs.visibility_public));
  expect(save).toHaveBeenCalledWith(true);
});

it('locks both settings while a change saves, then unlocks them', async () => {
  let finish: () => void = () => {};
  const save = renderDialog(
    false,
    vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    )
  );

  fireEvent.click(option(docs.visibility_public));
  expect(save).toHaveBeenCalledTimes(1);
  await waitFor(() =>
    expect(option(docs.visibility_public).hasAttribute('disabled')).toBe(true)
  );
  expect(option(docs.visibility_private).hasAttribute('disabled')).toBe(true);

  // The disabled rows take no clicks, so choosing again while the first
  // change saves starts no second save. This proves the visible lock; the
  // `pending` check in the handler is a backstop that a disabled row never
  // reaches.
  fireEvent.click(option(docs.visibility_public));
  expect(save).toHaveBeenCalledTimes(1);

  await act(async () => finish());
  await waitFor(() =>
    expect(option(docs.visibility_private).hasAttribute('disabled')).toBe(
      false
    )
  );
  expect(option(docs.visibility_public).hasAttribute('disabled')).toBe(false);
});
