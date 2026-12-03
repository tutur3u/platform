// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import {
  MIRA_CAPTION_LINGER_MS,
  type MiraCaptionLine,
  MiraCaptionStrip,
  mergeCaptions,
} from './mira-caption-strip';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const t = messages.meet.live.captions;

function view(props: {
  captions: MiraCaptionLine[];
  speaking?: boolean;
  hearingYou?: boolean;
}) {
  return (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      <MiraCaptionStrip
        captions={props.captions}
        speaking={props.speaking ?? false}
        hearingYou={props.hearingYou ?? false}
      />
    </NextIntlClientProvider>
  );
}

it('shows the latest Mira line marked as Mira, then hides when quiet', () => {
  vi.useFakeTimers();
  const now = Date.now();
  const { rerender } = render(view({ captions: [] }));
  expect(screen.queryByTestId('mira-caption-strip')).toBeNull();
  rerender(
    view({
      captions: [
        { text: 'First answer', at: now - 10 },
        { text: 'Hello. How can I help you today?', at: now },
      ],
      speaking: true,
    })
  );
  const latest = screen
    .getByTestId('mira-caption-strip')
    .querySelector('[data-slot="mira-caption-latest"]');
  expect(latest?.textContent).toBe(
    `${t.speaker_mira} Hello. How can I help you today?`
  );
  expect(latest?.getAttribute('aria-live')).toBe('polite');
  rerender(
    view({
      captions: [{ text: 'Hello. How can I help you today?', at: now }],
    })
  );
  act(() => vi.advanceTimersByTime(MIRA_CAPTION_LINGER_MS + 10));
  expect(screen.queryByTestId('mira-caption-strip')).toBeNull();
});

it('expands into a short history and collapses again', () => {
  const now = Date.now();
  const captions = Array.from({ length: 8 }, (_, index) => ({
    text: `Line ${index}`,
    at: now - 1000 + index,
  }));
  render(view({ captions, speaking: true }));
  fireEvent.click(screen.getByRole('button', { name: t.expand }));
  const strip = screen.getByTestId('mira-caption-strip');
  expect(strip.getAttribute('data-expanded')).toBe('true');
  const items = strip.querySelectorAll('[data-slot="mira-caption-history"] li');
  expect(items).toHaveLength(6);
  expect(items[0]?.textContent).toContain('Line 2');
  fireEvent.click(screen.getByRole('button', { name: t.collapse }));
  expect(strip.getAttribute('data-expanded')).toBe('false');
});

it('shows the private listening cue only to the person Mira hears', () => {
  const { rerender } = render(view({ captions: [], hearingYou: false }));
  expect(screen.queryByText(t.hearing_you)).toBeNull();
  rerender(view({ captions: [], hearingYou: true }));
  expect(screen.getByText(t.speaker_you)).toBeTruthy();
  expect(screen.getByText(t.hearing_you)).toBeTruthy();
});

it('keeps a bounded, ordered history across room updates', () => {
  const merged = mergeCaptions(
    [
      { text: 'a', at: 1 },
      { text: 'b', at: 2 },
    ],
    [
      { text: 'b', at: 2 },
      { text: 'c', at: 3 },
    ]
  );
  expect(merged.map((line) => line.text)).toEqual(['a', 'b', 'c']);
});

it('ships every caption string in Vietnamese', () => {
  expect(Object.keys(viMessages.meet.live.captions).sort()).toEqual(
    Object.keys(t).sort()
  );
});
