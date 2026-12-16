// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import enMessages from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import type { MeetToolDefinition } from '../tools/registry';
import { ActivitiesMenu } from './activities-menu';
import { liveActivityTiles } from './live-activities-section';

const ux = vi.hoisted(() => ({ v2: true }));
vi.mock('../prejoin/prejoin-context', () => ({
  useMeetUxV2: () => ux.v2,
}));

const icon = () => null;
const polls: MeetToolDefinition = {
  id: 'polls',
  label: 'meet.call.polls.title',
  icon,
  Panel: () => null,
};
const held = enMessages.meet.call.activities.unavailable;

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
  ux.v2 = true;
});

function openMenu({
  tools = [],
  boardHeld = false,
  toolsHeld = false,
  board,
  locale = 'en',
}: {
  tools?: MeetToolDefinition[];
  boardHeld?: boolean;
  toolsHeld?: boolean;
  board?: { active: boolean; toggle: () => void };
  locale?: 'en' | 'vi';
}) {
  const messages = locale === 'en' ? enMessages : viMessages;
  render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <NuqsTestingAdapter>
        <ActivitiesMenu
          tools={tools}
          openToolIds={[]}
          onTool={vi.fn()}
          board={board}
          boardHeld={boardHeld}
          toolsHeld={toolsHeld}
        />
      </NuqsTestingAdapter>
    </NextIntlClientProvider>
  );
  const trigger = screen.queryByRole('button', {
    name: messages.meet.call.activities.button,
  });
  if (trigger) fireEvent.click(trigger);
  return trigger;
}

it('lists a held Whiteboard with its reason and no launch action', () => {
  openMenu({ tools: [polls], boardHeld: true });
  expect(screen.getByText(held.whiteboard_guests)).toBeTruthy();
  expect(
    screen.queryByRole('button', { name: /Open Whiteboard|Start Whiteboard/u })
  ).toBeNull();
});

it('lists the Whiteboard normally when it is offered', () => {
  openMenu({ board: { active: false, toggle: vi.fn() } });
  expect(screen.queryByText(held.whiteboard_guests)).toBeNull();
});

it('keeps the menu for someone held from every tool and says why', () => {
  const trigger = openMenu({ toolsHeld: true });
  expect(trigger).toBeTruthy();
  expect(screen.getByText(held.hosts_only)).toBeTruthy();
});

it('shows no held reason while something can still be started', () => {
  openMenu({ tools: [polls], toolsHeld: true });
  expect(screen.queryByText(held.hosts_only)).toBeNull();
});

it('hides the menu when nothing is held and nothing is listed', () => {
  expect(openMenu({})).toBeNull();
});

it('says why in Vietnamese too', () => {
  openMenu({ toolsHeld: true, boardHeld: true, locale: 'vi' });
  const vi = viMessages.meet.call.activities.unavailable;
  expect(screen.getByText(vi.whiteboard_guests)).toBeTruthy();
  expect(screen.getByText(vi.hosts_only)).toBeTruthy();
});

it('never lists a held tile as a live entry to join', () => {
  const live = [{ id: 'board', startedBy: 'p1', startedAt: 1 }];
  const heldBoard = {
    id: 'whiteboard',
    stageId: 'board',
    label: 'Whiteboard',
    icon,
    active: false,
    unavailable: held.whiteboard_guests,
  };
  expect(liveActivityTiles(live, [heldBoard])).toEqual([]);
  const { unavailable: _reason, ...openBoard } = heldBoard;
  expect(liveActivityTiles(live, [openBoard])).toHaveLength(1);
});
