// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { MiraPermissionsCard } from './mira-permissions-card';

const labels = messages.meet.call.miraEverywhere.permissions;
afterEach(cleanup);

it('leaves out capabilities the server did not report and keeps private data blocked', () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MiraPermissionsCard />
    </NextIntlClientProvider>
  );
  for (const label of [labels.readPrivate, labels.blocked])
    expect(screen.getByText(label)).toBeTruthy();
  for (const label of [
    labels.title,
    labels.draft,
    labels.editDocs,
    labels.suggestCode,
    'Unavailable',
  ])
    expect(screen.queryByText(label)).toBeNull();
  expect(screen.queryByRole('switch')).toBeNull();
});

it('shows reported capabilities read-only without a host callback', () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MiraPermissionsCard
        enabled={{ draft: true, editDocs: false, suggestCode: false }}
      />
    </NextIntlClientProvider>
  );
  expect(screen.getByText(labels.title)).toBeTruthy();
  expect(screen.getAllByText(labels.disabled)).toHaveLength(2);
  expect(screen.getAllByText(labels.available)).toHaveLength(1);
  expect(screen.queryByRole('switch')).toBeNull();
});

it('leaves out a single capability missing from a partial report', () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MiraPermissionsCard
        enabled={
          { draft: true } as unknown as Parameters<
            typeof MiraPermissionsCard
          >[0]['enabled']
        }
        onToggle={vi.fn()}
      />
    </NextIntlClientProvider>
  );
  expect(screen.getByText(labels.draft)).toBeTruthy();
  expect(screen.queryByText(labels.editDocs)).toBeNull();
  expect(screen.queryByText(labels.suggestCode)).toBeNull();
  expect(screen.getAllByRole('switch')).toHaveLength(1);
});

it('asks the host callback to toggle only a public capability and leaves a failed setting intact', async () => {
  const onToggle = vi.fn(async () => {
    throw new Error('Denied');
  });
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MiraPermissionsCard
        enabled={{ draft: true, editDocs: false, suggestCode: true }}
        onToggle={onToggle}
      />
    </NextIntlClientProvider>
  );
  const draft = screen.getByRole('switch', { name: labels.draft });
  expect(screen.getAllByRole('switch')).toHaveLength(3);
  expect(screen.queryByRole('switch', { name: labels.readPrivate })).toBeNull();
  fireEvent.click(draft);
  expect(onToggle).toHaveBeenCalledWith('draft', false);
  expect((await screen.findByRole('alert')).textContent).toBe(labels.failed);
  expect(draft.getAttribute('aria-checked')).toBe('true');
});

it('labels each permitted activity as available', () => {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MiraPermissionsCard
        enabled={{ draft: true, editDocs: true, suggestCode: true }}
        fixedRules
      />
    </NextIntlClientProvider>
  );
  expect(screen.getAllByText(labels.available)).toHaveLength(3);
  expect(screen.queryByText('Unavailable')).toBeNull();
});
