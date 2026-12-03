// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import { useActivityOpenPrompt } from '../stage-layout/use-activity-open-prompt';
import { useActivityPlacementPreference } from '../stage-layout/use-activity-placement-preference';
import { ActivityPlacementSetting } from './activity-placement-setting';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

// The choice lives in module memory for the page's life, so each test uses
// its own meeting.
type Ids = { meetingId: string };

function Overview({ meetingId }: Ids) {
  const control = useActivityPlacementPreference('person', meetingId);
  return <ActivityPlacementSetting control={control} variant="bar" />;
}

function SettingsDialog({ meetingId }: Ids) {
  const control = useActivityPlacementPreference('person', meetingId);
  return <ActivityPlacementSetting control={control} variant="card" />;
}

function PromptProbe({ meetingId }: Ids) {
  const prompt = useActivityOpenPrompt({
    stage: { open: () => {} },
    openIds: ['tool:polls'],
    accountId: 'person',
    meetingId,
  });
  return <output data-testid="prompt">{prompt.preference ?? 'ask'}</output>;
}

function renderBoth(meetingId: string) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <Overview meetingId={meetingId} />
      <SettingsDialog meetingId={meetingId} />
      <PromptProbe meetingId={meetingId} />
    </NextIntlClientProvider>
  );
  const [overview, settings] = screen.getAllByRole('radiogroup', {
    name: 'When opening another activity',
  });
  return { overview: within(overview!), settings: within(settings!) };
}

const pressed = (scope: ReturnType<typeof within>, name: string) =>
  scope.getByRole('radio', { name }).getAttribute('aria-checked');

it('keeps the Settings dialog and the Activities overview on one choice', () => {
  const { overview, settings } = renderBoth('meeting-sync');
  expect(pressed(overview, 'Ask every time')).toBe('true');
  expect(pressed(settings, 'Ask every time')).toBe('true');

  fireEvent.click(settings.getByRole('radio', { name: 'Only this' }));
  expect(pressed(overview, 'Only this')).toBe('true');
  expect(pressed(settings, 'Only this')).toBe('true');
  expect(screen.getByTestId('prompt').textContent).toBe('only');

  fireEvent.click(overview.getByRole('radio', { name: 'Alongside' }));
  expect(pressed(settings, 'Alongside')).toBe('true');
  expect(screen.getByTestId('prompt').textContent).toBe('alongside');

  fireEvent.click(overview.getByRole('radio', { name: 'Ask every time' }));
  expect(pressed(settings, 'Ask every time')).toBe('true');
  expect(screen.getByTestId('prompt').textContent).toBe('ask');
});

it('restores the saved choice when Settings opens later', () => {
  window.sessionStorage.setItem(
    'meet:activity-placement:v1:person:meeting-restore',
    'alongside'
  );
  render(
    <NextIntlClientProvider locale="vi" messages={viMessages}>
      <SettingsDialog meetingId="meeting-restore" />
    </NextIntlClientProvider>
  );
  const group = within(
    screen.getByRole('radiogroup', {
      name: viMessages.meet.call.activity_placement.pref_label,
    })
  );
  expect(
    group
      .getByRole('radio', {
        name: viMessages.meet.call.activity_placement.pref_alongside,
      })
      .getAttribute('aria-checked')
  ).toBe('true');
});

it('keeps the choice for this page when the browser refuses to save it', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  const { overview, settings } = renderBoth('meeting-quota');
  fireEvent.click(settings.getByRole('radio', { name: 'Only this' }));
  expect(pressed(overview, 'Only this')).toBe('true');
  expect(screen.getByTestId('prompt').textContent).toBe('only');
});

it('asks again when chosen even if the browser cannot forget the saved choice', () => {
  window.sessionStorage.setItem(
    'meet:activity-placement:v1:person:meeting-forget',
    'alongside'
  );
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError');
  });
  const { overview, settings } = renderBoth('meeting-forget');
  expect(pressed(settings, 'Alongside')).toBe('true');
  fireEvent.click(overview.getByRole('radio', { name: 'Ask every time' }));
  expect(pressed(settings, 'Ask every time')).toBe('true');
  expect(screen.getByTestId('prompt').textContent).toBe('ask');
});

it('gives each placement choice a 44px target on touch screens', () => {
  const { overview } = renderBoth('meeting-touch');
  for (const name of ['Ask every time', 'Only this', 'Alongside']) {
    expect(overview.getByRole('radio', { name }).className).toContain(
      'pointer-coarse:h-11'
    );
  }
});
