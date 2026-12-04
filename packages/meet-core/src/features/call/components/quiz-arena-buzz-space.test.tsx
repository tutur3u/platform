// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { BuzzButton } from './quiz-arena-play';

afterEach(cleanup);

function show(onBuzz: () => void) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <BuzzButton disabled={false} onBuzz={onBuzz} />
    </NextIntlClientProvider>
  );
}

it('buzzes on Space from the page', () => {
  const onBuzz = vi.fn();
  show(onBuzz);
  fireEvent.keyDown(document.body, { code: 'Space', key: ' ' });
  expect(onBuzz).toHaveBeenCalledTimes(1);
});

it('leaves a Space another shortcut already handled', () => {
  const onBuzz = vi.fn();
  const claim = (event: KeyboardEvent) => event.preventDefault();
  // Registered first, the way the room timer's host shortcut would be.
  window.addEventListener('keydown', claim);
  show(onBuzz);
  fireEvent.keyDown(document.body, { code: 'Space', key: ' ' });
  window.removeEventListener('keydown', claim);
  expect(onBuzz).not.toHaveBeenCalled();
});
