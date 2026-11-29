// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../../../../../../../../messages/en.json';
import { EventRoomQr } from './event-room-qr';

const joinUrl = 'https://tuturuuu.com/meet/e/edufest-meet';

function renderQr(shortUrl: string | null) {
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <EventRoomQr room={{ joinUrl, shortUrl, slug: 'edufest-meet' }} />
    </NextIntlClientProvider>
  );
  return screen.getByTestId('event-room-qr');
}

describe('EventRoomQr', () => {
  it('encodes the short link when the room has one', () => {
    const qr = renderQr('https://ttr.gg/edufest-meet');
    expect(qr.getAttribute('data-value')).toBe('https://ttr.gg/edufest-meet');
    expect(qr.querySelector('title')?.textContent).toBe(
      'https://ttr.gg/edufest-meet'
    );
    expect(qr.querySelectorAll('path').length).toBeGreaterThan(0);
  });

  it('falls back to the join URL without a short link', () => {
    expect(renderQr(null).getAttribute('data-value')).toBe(joinUrl);
  });

  it('falls back to the join URL when the short link is blank', () => {
    expect(renderQr('  ').getAttribute('data-value')).toBe(joinUrl);
  });

  it('offers PNG and SVG downloads', () => {
    renderQr(null);
    expect(screen.getByRole('button', { name: /PNG/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /SVG/ })).toBeInTheDocument();
  });
});
