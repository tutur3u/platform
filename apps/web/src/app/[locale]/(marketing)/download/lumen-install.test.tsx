// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import { expect, it, vi } from 'vitest';
import en from '../../../../../messages/en.json';
import vietnamese from '../../../../../messages/vi.json';
import { LUMEN_MAC_URL, LumenInstall } from './lumen-install';

const messages = { en, vi: vietnamese };
let locale: 'en' | 'vi';

vi.mock('next-intl/server', () => ({
  getTranslations: () =>
    createTranslator({
      locale,
      messages: { desktop_download: messages[locale].desktop_download },
      namespace: 'desktop_download',
    }),
}));

it.each(['en', 'vi'] as const)('offers the Mac app in %s', async (lang) => {
  locale = lang;
  const { lumen } = messages[lang].desktop_download;
  render(await LumenInstall());

  expect(screen.getByRole('region', { name: 'Lumen' })).toHaveAttribute(
    'id',
    'lumen'
  );
  expect(
    screen.getByRole('link', { name: lumen.download_mac })
  ).toHaveAttribute('href', LUMEN_MAC_URL);
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getByText(lumen.mac_note)).toBeInTheDocument();
});
