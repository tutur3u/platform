// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import enMessages from '../../../../../../messages/en.json';
import viMessages from '../../../../../../messages/vi.json';
import DocumentShareDialog from './document-share-dialog';

vi.mock('qrcode.react', () => ({ QRCodeCanvas: () => null }));

// A private doc stays readable to every member with manage_documents, so the
// private choice names that audience instead of promising "only me".
const PRIVATE_LABEL = {
  en: 'Only me and document managers',
  vi: 'Chỉ tôi và người quản lý tài liệu',
} as const;

describe('Docs share dialog visibility copy', () => {
  it.each([
    ['en', enMessages],
    ['vi', viMessages],
  ] as const)('names who can open a private doc in %s', (locale, messages) => {
    const errors: string[] = [];
    render(
      <NextIntlClientProvider
        locale={locale}
        messages={messages}
        onError={(error) => errors.push(error.message)}
      >
        <DocumentShareDialog
          isOpen
          onClose={() => {}}
          documentId="00000000-0000-4000-8000-000000000002"
          isPublic={false}
          onUpdateVisibility={async () => {}}
        />
      </NextIntlClientProvider>
    );

    expect(errors).toEqual([]);
    expect(
      screen.getByRole('button', { name: PRIVATE_LABEL[locale] })
    ).toBeTruthy();
    expect(screen.queryByText('Only me')).toBeNull();
  });
});
