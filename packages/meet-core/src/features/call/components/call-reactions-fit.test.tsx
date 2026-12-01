// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../apps/meet/messages/en.json';
import { ReactionPicker } from './call-reactions';

afterEach(cleanup);

it('lets all six reactions share a narrow row and wrap instead of clipping', () => {
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <ReactionPicker react={vi.fn()} />
    </NextIntlClientProvider>
  );
  const group = screen.getByRole('group');
  expect(group.className).toContain('flex-wrap');
  expect(group.className).toContain('w-full');
  expect(group.className).not.toContain('overflow-x');
  expect(screen.getAllByRole('button')).toHaveLength(6);
  for (const button of screen.getAllByRole('button'))
    expect(button.className).toContain('shrink-0');
});
