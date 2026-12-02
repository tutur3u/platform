// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it } from 'vitest';
import messages from '../../../../../apps/meet/messages/en.json';
import { MeetingTranscript } from './meeting-transcript';

afterEach(cleanup);
it('displays each batched source name and timestamp while keeping old mixed chunks unattributed', () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MeetingTranscript
        chunks={[
          {
            id: 'new',
            sequence: 0,
            start_seconds: 0,
            duration_seconds: 10,
            status: 'completed',
            transcript: 'Combined',
            cost_usd: null,
            segments: [
              {
                speaker: {
                  accountId: 'alice',
                  displayName: 'Alice',
                  kind: 'microphone',
                },
                kind: 'microphone',
                startSeconds: 0,
                transcript: 'I will review',
              },
              {
                speaker: {
                  accountId: 'bob',
                  displayName: 'bob@example.com',
                  kind: 'shared_audio',
                },
                kind: 'shared_audio',
                startSeconds: 3,
                transcript: 'Shared clip',
              },
            ],
          },
          {
            id: 'old',
            sequence: 1,
            start_seconds: 10,
            duration_seconds: 10,
            status: 'completed',
            transcript: 'Historical mixed audio',
            cost_usd: null,
          },
        ]}
      />
    </NextIntlClientProvider>
  );
  expect(screen.queryByText('Alice')).toBeNull();
  expect(screen.queryByText('bob@example.com')).toBeNull();
  expect(screen.getByText('0:03')).toBeTruthy();
  expect(screen.getAllByText('Unattributed audio')[0]).toBeTruthy();
  expect(screen.getByText('Historical mixed audio')).toBeTruthy();
});

it('renders one removal banner and never renders erased lines or fallback text', () => {
  const chunks = ['one', 'two'].map((id) => ({
    id,
    sequence: 0,
    start_seconds: 0,
    duration_seconds: 1,
    status: 'completed',
    transcript: 'RETAINED fallback',
    cost_usd: null,
    segments: [{ erased: true as const }],
  }));
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MeetingTranscript chunks={chunks} />
    </NextIntlClientProvider>
  );
  expect(
    screen.getAllByText('Some content was removed from this transcript.')
  ).toHaveLength(1);
  expect(screen.queryByText('RETAINED fallback')).toBeNull();
});

it('shows a resolved verified selector label and keeps unknown or erased sources unattributed', () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MeetingTranscript
        chunks={[
          {
            id: 'fixture',
            sequence: 0,
            start_seconds: 0,
            duration_seconds: 3,
            status: 'completed',
            transcript: '',
            cost_usd: null,
            segments: [
              {
                speaker: {
                  selector: 'verified',
                  kind: 'microphone',
                  label: 'Roster Alice',
                },
                kind: 'microphone',
                startSeconds: 0,
                transcript: 'Consented speech',
              },
              {
                speaker: null,
                kind: 'microphone',
                startSeconds: 1,
                transcript: 'Unknown source',
              },
              { erased: true },
            ],
          },
        ]}
      />
    </NextIntlClientProvider>
  );
  expect(screen.getByText('Roster Alice')).toBeTruthy();
  expect(screen.getByText('Unattributed audio')).toBeTruthy();
  expect(
    screen.getByText('Some content was removed from this transcript.')
  ).toBeTruthy();
});

it('collapses repeated no-speech chunks into one quiet row that can be hidden', () => {
  const silent = (id: string, sequence: number, start: number) => ({
    id,
    sequence,
    start_seconds: start,
    duration_seconds: 10,
    status: 'completed',
    transcript: '[Không có lời nói nghe được]',
    cost_usd: null,
  });
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MeetingTranscript
        chunks={[
          { ...silent('a', 0, 0), transcript: 'Opening remarks' },
          silent('b', 1, 21),
          silent('c', 2, 31),
          silent('d', 3, 41),
          silent('e', 4, 51),
          { ...silent('f', 5, 61), transcript: 'Back to the agenda' },
        ]}
      />
    </NextIntlClientProvider>
  );
  const ai = messages.meet.ai;
  const rows = screen.getAllByTestId('transcript-noise');
  expect(rows).toHaveLength(1);
  expect(rows[0]?.textContent).toBe(
    `0:21${ai.noise_silence} · ${ai.noise_until.replace('{time}', '0:51')}`
  );
  expect(screen.queryByText('[Không có lời nói nghe được]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: ai.noise_hide }));
  expect(screen.queryByTestId('transcript-noise')).toBeNull();
  expect(screen.getByText('Opening remarks')).toBeTruthy();
  expect(screen.getByText('Back to the agenda')).toBeTruthy();
});

it('shows failed audio as an inline gap and preserves unattributed speech', () => {
  const chunk = {
    id: 'failed',
    sequence: 0,
    start_seconds: 20,
    duration_seconds: 10,
    cost_usd: null,
  };
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MeetingTranscript
        showGaps
        chunks={[
          { ...chunk, status: 'failed', transcript: null },
          {
            ...chunk,
            id: 'speech',
            sequence: 1,
            start_seconds: 30,
            status: 'completed',
            transcript: 'Saved words',
          },
        ]}
      />
    </NextIntlClientProvider>
  );
  expect(
    screen.getByText('Audio missing').parentElement?.parentElement?.textContent
  ).toContain('0:20');
  expect(screen.getByText('Saved words')).toBeTruthy();
  expect(screen.getAllByText(messages.meet.ai.speaker_unknown)).toHaveLength(1);
});

it('hides noise by default and restores each account’s choice', () => {
  const chunks = [
    {
      id: 'quiet',
      sequence: 0,
      start_seconds: 0,
      duration_seconds: 10,
      status: 'completed',
      transcript: null,
      cost_usd: null,
    },
  ];
  const show = (account: string) =>
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <MeetingTranscript
          chunks={chunks}
          noisePreferenceKey={`test:noise:${account}`}
        />
      </NextIntlClientProvider>
    );
  localStorage.removeItem('test:noise:first');
  localStorage.removeItem('test:noise:second');
  const toggle = () =>
    screen.getByRole('switch', { name: messages.meet.ai.noise_hide });
  show('first');
  expect(toggle().getAttribute('aria-checked')).toBe('true');
  expect(screen.queryByText(messages.meet.ai.noise_silence)).toBeNull();
  fireEvent.click(toggle());
  expect(screen.getByText(messages.meet.ai.noise_silence)).toBeTruthy();
  cleanup();
  show('first');
  expect(toggle().getAttribute('aria-checked')).toBe('false');
  cleanup();
  show('second');
  expect(toggle().getAttribute('aria-checked')).toBe('true');
});
