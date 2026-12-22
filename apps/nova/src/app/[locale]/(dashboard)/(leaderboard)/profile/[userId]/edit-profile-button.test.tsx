import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../../messages/en.json';
import { EditProfileButton } from './edit-profile-button';

vi.mock('@/constants/common', () => ({ TTR_URL: 'https://tuturuuu.com' }));

afterEach(cleanup);

it('opens the profile tab of the account settings on the main site', () => {
  render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <EditProfileButton />
    </NextIntlClientProvider>
  );

  const link = screen.getByRole('link', {
    name: en.nova['profile-page']['edit-profile'],
  });
  expect(link.getAttribute('href')).toBe(
    'https://tuturuuu.com/personal?settingsDialog=open&settingsTab=profile'
  );
});
