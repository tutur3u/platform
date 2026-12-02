// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it } from 'vitest';
import en from '../../../../../../apps/meet/messages/en.json';
import { ParticipantPreview } from './participant-preview';

afterEach(cleanup);
const t = en.meet.call.participant_preview;

const preview = (live?: boolean) => (
  <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
    <ParticipantPreview defaultOpen live={live}>
      <p>Question</p>
    </ParticipantPreview>
  </NextIntlClientProvider>
);

it('says Live only while the copy follows the room', () => {
  const view = render(preview());
  expect(screen.getByText(t.live)).toBeTruthy();
  // A failed read leaves the copy on the last state it saw.
  view.rerender(preview(false));
  expect(screen.queryByText(t.live)).toBeNull();
  expect(screen.getByText(t.stale)).toBeTruthy();
});
