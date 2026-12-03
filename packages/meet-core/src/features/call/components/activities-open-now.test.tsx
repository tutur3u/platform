// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import type { MeetToolDefinition } from '../tools/registry';
import { ActivitiesMenu } from './activities-menu';
import type { ActivityNavigation } from './activity-launch-control';

const icon = () => null;
const tool = (id: string, label: string): MeetToolDefinition => ({
  id,
  label,
  icon,
  Panel: () => null,
});
const a = messages.meet.call.activities;
const pollsLabel = messages.meet.call.polls.title;

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function openMenu(openToolIds: string[], navigation?: ActivityNavigation) {
  const action = { active: false, toggle: vi.fn() };
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <NuqsTestingAdapter>
        <ActivitiesMenu
          tools={[
            tool('polls', 'meet.call.polls.title'),
            tool('live-qa', 'Q&A'),
          ]}
          openToolIds={openToolIds}
          onTool={vi.fn()}
          collaboration={{ programming: action, document: action }}
          navigation={navigation}
        />
      </NuqsTestingAdapter>
    </NextIntlClientProvider>
  );
  fireEvent.click(
    screen.getByRole('button', {
      name: openToolIds.length
        ? `${a.button}, ${openToolIds.length} open`
        : a.button,
    })
  );
  return within(screen.getByRole('navigation', { name: a.title }));
}

it('leads the sidebar with what is open, apart from its purpose group', () => {
  const nav = openMenu(['polls']);
  const labels = nav
    .getAllByText(/./, { selector: '[data-sidebar="group-label"]' })
    .map((label) => label.textContent);
  expect(labels.slice(0, 2)).toEqual([a.groups.overview, a.open_now]);
  // Polls is listed once, under Open now; Q&A stays in its purpose group.
  expect(nav.getAllByRole('button', { name: pollsLabel })).toHaveLength(1);
  expect(nav.getByRole('button', { name: 'Q&A' })).toBeTruthy();
});

it('leaves Open now out of the sidebar while nothing is open', () => {
  const nav = openMenu([]);
  expect(nav.queryByText(a.open_now)).toBeNull();
  expect(nav.getByRole('button', { name: pollsLabel })).toBeTruthy();
});

it('makes Open the one filled action and counts what is open', () => {
  openMenu(['polls']);
  const openButton = screen.getByRole('button', { name: `Open ${pollsLabel}` });
  const start = screen.getByRole('button', { name: 'Start Q&A' });
  expect(openButton.getAttribute('data-variant')).toBe('default');
  expect(start.getAttribute('data-variant')).toBe('outline');
  const heading = screen.getByRole('heading', { name: a.open_now });
  expect(within(heading).getByText('1')).toBeTruthy();
});

it('fills only the open activity when hosts can also bring people along', () => {
  openMenu(['polls'], {
    allowed: true,
    others: [{ userId: 'peer', displayName: 'Peer' }],
    paused: false,
    summon: vi.fn(),
    reveal: vi.fn(),
    openPanel: vi.fn(),
  });
  // A split control takes its fill from the group that joins its halves.
  const variant = (name: string) => {
    const button = screen.getByRole('button', { name });
    return (
      button.closest('[data-slot="button-group"]') ?? button
    ).getAttribute('data-variant');
  };
  expect(variant(`Open ${pollsLabel}`)).toBe('default');
  expect(variant(`Follow & Summon for ${pollsLabel}`)).toBe('default');
  expect(variant('Open Q&A')).toBe('outline');
  expect(variant('Follow & Summon for Q&A')).toBe('outline');
});

it('gives both halves of an outlined split control a 44px touch target', () => {
  openMenu(['polls'], {
    allowed: true,
    others: [{ userId: 'peer', displayName: 'Peer' }],
    paused: false,
    summon: vi.fn(),
    reveal: vi.fn(),
    openPanel: vi.fn(),
  });
  const open = screen.getByRole('button', { name: 'Open Q&A' });
  const guide = screen.getByRole('button', { name: 'Follow & Summon for Q&A' });
  const group = open.closest<HTMLElement>('[data-slot="button-group"]');
  expect(group?.getAttribute('data-variant')).toBe('outline');
  // The group's 1px border sits outside its items, so a group height would
  // leave each item 42px; the items size themselves and the group wraps them.
  expect(group?.classList.contains('pointer-coarse:h-11')).toBe(false);
  expect(group?.classList.contains('pointer-coarse:h-auto')).toBe(true);
  expect(open.classList.contains('pointer-coarse:h-11')).toBe(true);
  expect(guide.classList.contains('pointer-coarse:size-11')).toBe(true);
});

it.each([
  { state: 'closed', openToolIds: [] },
  { state: 'open', openToolIds: ['polls'] },
])(
  'finds an activity by its purpose while it is $state',
  async ({ openToolIds }) => {
    const nav = openMenu(openToolIds);
    const search = screen.getByRole('textbox', { name: a.search });
    fireEvent.focus(search);
    fireEvent.change(search, { target: { value: a.groups.engage } });
    // The filter has applied once entries outside the purpose are gone.
    await waitFor(() =>
      expect(nav.queryByRole('button', { name: a.all })).toBeNull()
    );
    expect(nav.getByRole('button', { name: pollsLabel })).toBeTruthy();
  }
);
