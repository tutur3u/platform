// @vitest-environment jsdom
import type {
  MeetRealtimePresence,
  MeetRoomView,
} from '@tuturuuu/realtime/meet';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { ActivityPresenceRow } from '../stage-layout/activity-presence';
import {
  ActivityLaunchControl,
  type ActivityNavigation,
} from './activity-launch-control';
import { ParticipantTile } from './participant-tile';
import { PeopleRailHeader } from './people-rail-controls';

afterEach(cleanup);

const wrap = (node: ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <TooltipProvider>{node}</TooltipProvider>
    </NextIntlClientProvider>
  );

const classesOf = (element: Element) => element.className.split(/\s+/u);
// A utility that draws a border edge, as opposed to a divider or a colour.
const drawsBorder = (element: Element) =>
  classesOf(element).some((name) => /^border(-[xytrbl])?(-\d+)?$/u.test(name));

const navigation = {
  allowed: true,
  others: [{ userId: 'peer', displayName: 'Peer' }],
  paused: false,
  summon: vi.fn(),
  openPanel: vi.fn(),
  reveal: vi.fn(),
} as unknown as ActivityNavigation;
const view = { surface: 'tool', toolId: 'polls' } as unknown as MeetRoomView;

describe('Open launch control', () => {
  it.each([
    ['filled', true, 'default'],
    ['outlined', false, 'outline'],
  ] as const)(
    'draws one %s pill with a single divider',
    (_, active, variant) => {
      wrap(
        <ActivityLaunchControl
          label="Polls"
          view={view}
          navigation={navigation}
          onOpen={vi.fn()}
          active={active}
        />
      );
      const group = screen.getByRole('group', { name: 'Polls' });
      expect(group.dataset.slot).toBe('button-group');
      expect(group.dataset.variant).toBe(variant);
      expect(classesOf(group)).toContain('divide-x');
      const halves = [...group.children];
      expect(halves).toHaveLength(2);
      // Only the group may draw an outer edge; the halves never do.
      for (const half of halves) {
        expect(drawsBorder(half)).toBe(false);
        expect(classesOf(half)).toContain('shadow-none');
        expect((half as HTMLElement).dataset.variant).not.toBe('outline');
      }
      expect(drawsBorder(group)).toBe(variant === 'outline');
    }
  );

  it('keeps a lone Open button as a plain pill', () => {
    wrap(
      <ActivityLaunchControl
        label="Polls"
        view={null}
        navigation={navigation}
        onOpen={vi.fn()}
        active={false}
      />
    );
    expect(screen.queryByRole('group')).toBeNull();
    const open = screen.getByRole('button', { name: 'Open Polls' });
    expect(open.dataset.variant).toBe('outline');
    expect(classesOf(open)).toContain('rounded-full');
  });

  it('gives Open a 44px target on touch screens, alone or grouped', () => {
    wrap(
      <>
        <ActivityLaunchControl
          label="Polls"
          view={null}
          navigation={navigation}
          onOpen={vi.fn()}
          active={false}
        />
        <ActivityLaunchControl
          label="Timer"
          view={view}
          navigation={navigation}
          onOpen={vi.fn()}
          active={false}
        />
      </>
    );
    const lone = screen.getByRole('button', { name: 'Open Polls' });
    expect(classesOf(lone)).toContain('pointer-coarse:h-11');
    // An outlined group's border sits outside its halves, so each half sizes
    // itself and the group wraps them.
    const group = screen.getByRole('group', { name: 'Timer' });
    expect(classesOf(group)).not.toContain('pointer-coarse:h-11');
    const [open, menu] = group.children;
    expect(classesOf(open)).toContain('pointer-coarse:h-11');
    expect(classesOf(menu)).toContain('pointer-coarse:size-11');
  });
});

describe('people rail tiles', () => {
  const participant = {
    userId: 'peer',
    displayName: 'Peer',
    media: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
  } as MeetRealtimePresence;
  const avatarArea = (badge?: { title: string; following?: boolean }) => {
    const { container, unmount } = wrap(
      <div data-activity-video-rail="">
        <ParticipantTile
          participant={participant}
          presenceOnly
          resumePlaybackLabel="Resume"
          activityBadge={badge}
        />
      </div>
    );
    const avatar = container.querySelector('[data-slot="avatar"]');
    const area = avatar?.parentElement?.parentElement;
    const chip = container.querySelector('[data-participant-activity]');
    const result = {
      area: area?.className ?? '',
      chipInArea: !!chip && !!area?.contains(chip),
    };
    unmount();
    return result;
  };

  it('centres the avatar in the same place whatever the activity chip', () => {
    const variants = [
      undefined,
      { title: 'Polls' },
      { title: 'Whiteboard' },
      { title: 'Polls', following: true },
    ].map(avatarArea);
    const [first] = variants;
    for (const variant of variants) {
      expect(variant.area).toBe(first!.area);
      expect(variant.chipInArea).toBe(false);
    }
    // The chip row and the name row are reserved alike across every viewport
    // (including portrait phones), so the avatar sits on the tile's centre line.
    expect(first!.area).toContain('bottom-9');
    expect(first!.area).toContain('in-data-[activity-video-rail]:top-9');
    expect(first!.area).toContain('place-items-center');
  });

  it('hides the people column with a borderless ghost button', () => {
    wrap(
      <PeopleRailHeader title="People (2)" hideLabel="Hide" onHide={vi.fn()} />
    );
    const button = screen.getByRole('button', { name: 'Hide' });
    expect(button.dataset.variant).toBe('ghost');
    expect(drawsBorder(button)).toBe(false);
  });
});

describe('activity presence stack', () => {
  it('holds every avatar on one fixed-height centre line', () => {
    const people = [1, 2, 3, 4, 5, 6].map((n) => ({
      userId: `u${n}`,
      displayName: `Player ${n}`,
      following: n === 2,
    }));
    const { container } = wrap(
      <ActivityPresenceRow activityId="polls" people={people} />
    );
    const row = container.querySelector('[data-activity-presence="polls"]')!;
    expect(classesOf(row)).toEqual(
      expect.arrayContaining(['flex', 'items-center', 'h-6'])
    );
    const items = [...row.children];
    // Four avatars plus the overflow count.
    expect(items).toHaveLength(5);
    for (const item of items) {
      expect(classesOf(item)).toContain('flex');
      expect(classesOf(item.firstElementChild!)).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^(inline-)?(flex|grid)$/u),
        ])
      );
    }
    expect(classesOf(items.at(-1)!.firstElementChild!)).toContain('size-6');
  });
});
