// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../../apps/meet/messages/en.json';
import { CallReactionsMenu } from './call-reactions';

const call = en.meet.call;

afterEach(cleanup);

it('sends a reaction and closes the popover in one tap', () => {
  const react = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <CallReactionsMenu react={react} />
    </NextIntlClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: call.reactions }));
  fireEvent.click(screen.getByRole('button', { name: call.reaction_heart }));
  expect(react).toHaveBeenCalledWith('heart');
  expect(
    screen.queryByRole('button', { name: call.reaction_heart })
  ).toBeNull();
});
