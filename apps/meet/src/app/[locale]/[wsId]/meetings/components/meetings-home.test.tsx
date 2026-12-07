// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const calendarConfig = vi.hoisted(() => ({
  url: 'https://calendar.example.test',
}));

vi.mock('next-intl', async () => {
  const messages = (await import('../../../../../../messages/en.json'))
    .default as Record<string, unknown>;
  const lookup = (path: string) =>
    path
      .split('.')
      .reduce<unknown>(
        (node, key) => (node as Record<string, unknown> | undefined)?.[key],
        messages
      );
  return {
    useLocale: () => 'en',
    useTranslations: (namespace: string) => (key: string) =>
      String(lookup(`${namespace}.${key}`) ?? `${namespace}.${key}`),
  };
});
vi.mock('@tuturuuu/icons', () => {
  const Icon = () => null;
  return {
    Calendar: Icon,
    ChevronRight: Icon,
    Ellipsis: Icon,
    Info: Icon,
    ExternalLink: Icon,
    Loader2: Icon,
    Pencil: Icon,
    Search: Icon,
    Trash2: Icon,
    Video: Icon,
    X: Icon,
  };
});
vi.mock('@tuturuuu/ui/button', () => ({
  Button: ({
    children,
    asChild: _asChild,
    ...props
  }: ComponentProps<'button'> & { asChild?: boolean }) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
}));
vi.mock('@tuturuuu/ui/dropdown-menu', () => {
  const Part = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    DropdownMenu: Part,
    DropdownMenuContent: () => null,
    DropdownMenuItem: Part,
    DropdownMenuSeparator: () => null,
    DropdownMenuTrigger: Part,
  };
});
vi.mock('@tuturuuu/ui/input', () => ({
  Input: (props: ComponentProps<'input'>) => <input {...props} />,
}));
vi.mock('@tuturuuu/ui/toggle-group', () => ({
  ToggleGroup: ({
    children,
    variant,
  }: {
    children: ReactNode;
    variant?: string;
  }) => (
    <div data-testid="filter-group" data-variant={variant}>
      {children}
    </div>
  ),
  ToggleGroupItem: ({ children }: { children: ReactNode }) => (
    <button type="button">{children}</button>
  ),
}));
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/constants/common', () => ({
  get CALENDAR_URL() {
    return calendarConfig.url;
  },
}));
vi.mock('@/features/call/components/meeting-local-time', () => ({
  useMeetingTimeZone: () => 'UTC',
}));
vi.mock('@/features/call/components/meeting-room-action', () => ({
  MeetingRoomAction: ({ meetingId }: { meetingId: string }) => (
    <span data-testid="room-action">{meetingId}</span>
  ),
}));

import { MeetingsHome } from './meetings-home';
import { UpcomingSection } from './upcoming-section';
import { classifyMeetings, DEFAULT_PAST_CHOICE } from './section-rules';
import type {
  CurrentMeetings,
  MeetingsHomeSchedule,
  PastCollapseChoice,
  PastController,
  OlderMeetings,
  ScheduledMeeting,
} from './types';

const NOW = '2026-03-10T12:00:00.000Z';

function meeting(id: string, time: string | null): ScheduledMeeting {
  return {
    calendar: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    creatorId: 'account-a',
    id,
    name: `Meeting ${id}`,
    time,
  };
}

const upcoming = [meeting('next', '2026-03-11T09:00:00.000Z')];
const past = [meeting('done', '2026-03-09T09:00:00.000Z')];

function schedule(current: CurrentMeetings): MeetingsHomeSchedule {
  return {
    ...current,
    calendarAccess: { status: 'unavailable' },
    evaluatedAt: NOW,
    past,
    upcoming,
    viewerTimezone: { source: 'browser', timeZone: null },
  };
}

function Harness({
  current = { current: [], currentSource: 'unavailable' },
  onChoiceChange = () => {},
  pastMeetings = past,
  older = { kind: 'complete' },
  filter = 'all',
  onLoadOlder = () => {},
}: {
  current?: CurrentMeetings;
  onChoiceChange?: (choice: PastCollapseChoice) => void;
  pastMeetings?: ScheduledMeeting[];
  older?: OlderMeetings;
  filter?: PastController['filter'];
  onLoadOlder?: () => void;
}) {
  const [choice, setChoice] = useState<PastCollapseChoice>(DEFAULT_PAST_CHOICE);
  const controller: PastController = {
    choice,
    count: { loaded: pastMeetings.length, more: older.kind !== 'complete' },
    filter,
    onChoiceChange: (next) => {
      setChoice(next);
      onChoiceChange(next);
    },
    onFilterChange: () => {},
    onLoadOlder,
    onRetry: () => {},
    onSearchChange: () => {},
    results: { kind: 'ready', meetings: pastMeetings, older },
    search: '',
  };
  return (
    <MeetingsHome
      accountId="account-a"
      management={{ onDelete: () => {}, onEdit: () => {} }}
      onRetry={() => {}}
      past={controller}
      state={{ kind: 'ready', schedule: schedule(current), sync: 'fresh' }}
      wsId="workspace-1"
    />
  );
}

afterEach(() => {
  cleanup();
  calendarConfig.url = 'https://calendar.example.test';
});

describe('Meetings home sections', () => {
  it.each([
    ['https://calendar.example.test', '/workspace-1'],
    ['https://calendar.example.test/calendar', '/calendar/workspace-1'],
    ['https://calendar.example.test/calendar/', '/calendar/workspace-1'],
  ])('preserves the Calendar base path for %s', (base, pathname) => {
    calendarConfig.url = base;
    render(
      <UpcomingSection
        accountId="account-a"
        calendarAccess={{ status: 'available' }}
        management={{ onDelete: () => {}, onEdit: () => {} }}
        meetings={[]}
        now={NOW}
        timeZone="UTC"
        wsId="workspace-1"
      />
    );
    expect(
      screen.getByRole('link', { name: 'Open Calendar' }).getAttribute('href')
    ).toBe(`https://calendar.example.test${pathname}`);
  });

  it('loads older meetings when the fetched page has no past meetings', () => {
    const onLoadOlder = vi.fn();
    render(
      <Harness
        onLoadOlder={onLoadOlder}
        older={{ kind: 'available' }}
        pastMeetings={[]}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Past/ }));
    expect(screen.getByText('No past meetings')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Load older meetings' })
    );
    expect(onLoadOlder).toHaveBeenCalledOnce();
  });

  it('loads older meetings when Mine filters out the fetched past meetings', () => {
    const onLoadOlder = vi.fn();
    render(
      <Harness
        filter="mine"
        onLoadOlder={onLoadOlder}
        older={{ kind: 'available' }}
        pastMeetings={[
          {
            ...meeting('other', '2026-03-09T09:00:00.000Z'),
            creatorId: 'another-account',
          },
        ]}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Past/ }));
    expect(screen.getByText('No past meetings match')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Load older meetings' })
    );
    expect(onLoadOlder).toHaveBeenCalledOnce();
  });

  it('keeps Past collapsed by default and mounts no past rows', () => {
    render(<Harness />);
    const toggle = screen.getByRole('button', { name: /Past/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Meeting done')).toBeNull();
    expect(screen.getByText('Meeting next')).toBeTruthy();
  });

  it('expands and collapses Past from a keyboard-operable disclosure', () => {
    const onChoiceChange = vi.fn();
    render(<Harness onChoiceChange={onChoiceChange} />);
    const toggle = screen.getByRole('button', { name: /Past/ });
    // A native button activates on Enter and Space by dispatching click.
    expect(toggle.tagName).toBe('BUTTON');
    expect(toggle.getAttribute('type')).toBe('button');
    toggle.focus();
    expect(document.activeElement).toBe(toggle);

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const panel = document.getElementById(
      toggle.getAttribute('aria-controls') ?? ''
    );
    expect(panel?.textContent).toContain('Meeting done');
    expect(onChoiceChange).toHaveBeenLastCalledWith('expanded');

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Meeting done')).toBeNull();
    expect(onChoiceChange).toHaveBeenLastCalledWith('collapsed');
  });

  it('hides Current when no presence source is available', () => {
    render(<Harness />);
    expect(screen.queryByText('Happening now')).toBeNull();
  });

  it('shows Current with a join action for presence-reported meetings', () => {
    render(
      <Harness
        current={{
          current: [
            {
              ...meeting('00000000-0000-4000-8000-000000000001', NOW),
              participantCount: 3,
              viewerJoined: true,
            },
          ],
          currentSource: 'presence',
        }}
      />
    );
    expect(screen.getByText('Happening now')).toBeTruthy();
    const join = screen.getByText('Rejoin').closest('a');
    expect(join?.getAttribute('href')).toMatch(/^\/r\//);
  });

  const pastHeaders = () => {
    const toggle = screen.getByRole('button', { name: /Past/ });
    const panel = document.getElementById(
      toggle.getAttribute('aria-controls') ?? ''
    );
    return [...(panel?.querySelectorAll('h3') ?? [])].map(
      (node) => node.textContent
    );
  };

  it('groups past meetings by day with a relative day header and no per-row date', () => {
    render(
      <Harness
        pastMeetings={[
          meeting('y1', '2026-03-09T09:00:00.000Z'),
          meeting('y2', '2026-03-09T07:00:00.000Z'),
          meeting('old', '2026-02-20T09:00:00.000Z'),
        ]}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Past/ }));
    expect(pastHeaders()).toEqual(['Yesterday', 'Fri, Feb 20']);
    expect(
      screen.getByText('Meeting y1').parentElement?.textContent
    ).not.toMatch(/Mar 9/);
  });

  it('keeps a past meeting without a time under a no-time header', () => {
    render(<Harness pastMeetings={[meeting('legacy', null)]} />);
    fireEvent.click(screen.getByRole('button', { name: /Past/ }));
    expect(pastHeaders()).toEqual(['No time set']);
    expect(screen.getByText('Meeting legacy')).toBeTruthy();
  });

  it('uses the shared segmented control for the past filter', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: /Past/ }));
    expect(
      screen.getByTestId('filter-group').getAttribute('data-variant')
    ).toBe('default');
  });
});

describe('Upcoming empty state', () => {
  const props = {
    accountId: 'account-a',
    calendarAccess: { status: 'unavailable' } as const,
    management: { onDelete: () => {}, onEdit: () => {} },
    meetings: [] as ScheduledMeeting[],
    now: NOW,
    timeZone: 'UTC',
    wsId: 'workspace-1',
  };

  it('offers to schedule a meeting when the viewer can create one', () => {
    const onSchedule = vi.fn();
    render(<UpcomingSection {...props} onSchedule={onSchedule} />);
    expect(screen.getByText('Nothing scheduled')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Schedule meeting' }));
    expect(onSchedule).toHaveBeenCalledOnce();
  });

  it('shows no call to action without permission to create', () => {
    render(<UpcomingSection {...props} />);
    expect(screen.getByText('Nothing scheduled')).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Schedule meeting' })
    ).toBeNull();
  });

  it('puts the zone label beside the heading', () => {
    render(<UpcomingSection {...props} />);
    const heading = screen.getByRole('heading', { name: 'Upcoming' });
    expect(heading.parentElement?.textContent).toContain('Times in');
  });
});

describe('Default meeting names in the list', () => {
  const storedDefault = 'Cuộc họp chưa đặt tên';

  it('shows a stored default name in the viewer locale in Upcoming', () => {
    render(
      <UpcomingSection
        accountId="account-a"
        calendarAccess={{ status: 'unavailable' }}
        management={{ onDelete: () => {}, onEdit: () => {} }}
        meetings={[
          { ...meeting('vi', '2026-03-11T09:00:00.000Z'), name: storedDefault },
        ]}
        now={NOW}
        timeZone="UTC"
        wsId="workspace-1"
      />
    );
    expect(screen.getByText('Untitled meeting')).toBeTruthy();
    expect(screen.queryByText(storedDefault)).toBeNull();
  });

  it('shows a stored default name in the viewer locale under Current', () => {
    render(
      <Harness
        current={{
          current: [
            {
              ...meeting('00000000-0000-4000-8000-000000000002', NOW),
              name: storedDefault,
              participantCount: 2,
              viewerJoined: false,
            },
          ],
          currentSource: 'presence',
        }}
      />
    );
    expect(screen.getByText('Untitled meeting')).toBeTruthy();
    expect(screen.queryByText(storedDefault)).toBeNull();
  });
});

describe('Meetings home journey: a meeting that has started', () => {
  // 15:00-16:00 in Asia/Ho_Chi_Minh (UTC+7).
  const planning: ScheduledMeeting = {
    ...meeting('planning', '2026-12-07T08:00:00.000Z'),
    name: 'Strategic planning',
    calendar: {
      id: 'event-1',
      startAt: '2026-12-07T08:00:00.000Z',
      endAt: '2026-12-07T09:00:00.000Z',
    },
  };

  function renderAt(now: string, meetings: ScheduledMeeting[]) {
    const { upcoming, past } = classifyMeetings(meetings, now);
    const controller: PastController = {
      choice: 'expanded',
      count: { loaded: past.length, more: false },
      filter: 'all',
      onChoiceChange: () => {},
      onFilterChange: () => {},
      onLoadOlder: () => {},
      onRetry: () => {},
      onSearchChange: () => {},
      results: { kind: 'ready', meetings: past, older: { kind: 'complete' } },
      search: '',
    };
    render(
      <MeetingsHome
        accountId="account-a"
        management={{ onDelete: () => {}, onEdit: () => {} }}
        onRetry={() => {}}
        past={controller}
        state={{
          kind: 'ready',
          schedule: {
            calendarAccess: { status: 'available' },
            current: [],
            currentSource: 'unavailable',
            evaluatedAt: now,
            past,
            upcoming,
            viewerTimezone: { source: 'user-profile', timeZone: 'UTC' },
          },
          sync: 'fresh',
        }}
        wsId="workspace-1"
      />
    );
    return {
      upcoming: screen.getByRole('region', { name: /^Upcoming/ }),
      // Past is absent until it has a meeting.
      past: screen.queryByRole('region', { name: /^Past/ }),
    };
  }

  it('stays first in Upcoming, marked Now, until its end passes', () => {
    const later = meeting('later', '2026-12-07T10:00:00.000Z');
    const at1504 = renderAt('2026-12-07T08:04:00.000Z', [later, planning]);
    expect(screen.queryByText('Nothing scheduled')).toBeNull();
    const rows = at1504.upcoming.querySelectorAll('li') ?? [];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('Strategic planning');
    expect(rows[0]?.textContent).toContain('Now');
    expect(rows[1]?.textContent).not.toContain('Now');
    cleanup();

    const at1601 = renderAt('2026-12-07T09:01:00.000Z', [later, planning]);
    expect(at1601.upcoming.textContent).not.toContain('Strategic planning');
    expect(at1601.upcoming.textContent).not.toContain('Now');
    expect(at1601.past?.textContent).toContain('Strategic planning');
  });

  it('lists a meeting still running from yesterday under Today with its date', () => {
    const overnight: ScheduledMeeting = {
      ...meeting('overnight', '2026-12-06T22:00:00.000Z'),
      name: 'Overnight launch',
      calendar: {
        id: 'event-3',
        startAt: '2026-12-06T22:00:00.000Z',
        endAt: '2026-12-07T09:00:00.000Z',
      },
    };
    const { upcoming } = renderAt('2026-12-07T08:04:00.000Z', [
      planning,
      overnight,
    ]);
    const headings = upcoming.querySelectorAll('h3');
    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe('Today');
    const rows = upcoming.querySelectorAll('li');
    expect(rows[0]?.textContent).toContain('Overnight launch');
    expect(rows[0]?.textContent).toContain('Now');
    // Its start date, start and end, against start and end for today's row.
    expect(rows[0]?.querySelectorAll('time')).toHaveLength(3);
    expect(rows[1]?.querySelectorAll('time')).toHaveLength(2);
  });

  it('uses the default duration when the meeting has no Calendar end', () => {
    const untimed = meeting('untimed', '2026-12-07T08:00:00.000Z');
    expect(
      classifyMeetings([untimed], '2026-12-07T08:59:00.000Z').upcoming
    ).toEqual([untimed]);
    expect(
      classifyMeetings([untimed], '2026-12-07T09:00:00.000Z').past
    ).toEqual([untimed]);
    // A Calendar end shorter than the default still ends the meeting.
    const short: ScheduledMeeting = {
      ...meeting('short', '2026-12-07T08:00:00.000Z'),
      calendar: {
        id: 'event-2',
        startAt: '2026-12-07T08:00:00.000Z',
        endAt: '2026-12-07T08:30:00.000Z',
      },
    };
    expect(
      classifyMeetings([short], '2026-12-07T08:29:00.000Z').upcoming
    ).toEqual([short]);
    expect(classifyMeetings([short], '2026-12-07T08:31:00.000Z').past).toEqual([
      short,
    ]);
  });
});
