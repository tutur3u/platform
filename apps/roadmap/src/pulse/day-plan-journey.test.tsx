// @vitest-environment jsdom
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { DayPlanSection } from '@tuturuuu/roadmap-core/components/day-plan/day-plan-section.tsx';
import { RoadmapTabs } from '@tuturuuu/roadmap-core/components/tabs.tsx';
import type {
  DayPlanItem,
  DayPlanState,
} from '@tuturuuu/roadmap-core/day-plan/model.ts';
import en from '@tuturuuu/roadmap-core/messages/en.json';
import vi from '@tuturuuu/roadmap-core/messages/vi.json';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

// 12:00 on Monday 7 Dec 2026 in Ho Chi Minh City.
const NOW = Date.parse('2026-12-07T05:00:00Z');
const TASK = 'https://tuturuuu.com/tasks/internal/tasks/';
const minhAnh = { name: 'Minh Anh', initials: 'MA' };
const tuan = { name: 'Tuấn', initials: 'T' };
const bao = { name: 'Bảo', initials: 'B' };

function item(
  date: string,
  title: string,
  owner: DayPlanItem['owner'],
  status: DayPlanItem['status'],
  due: string | null = null
): DayPlanItem {
  const progress = { planned: 0, in_progress: 50, review: 80, done: 100 }[
    status
  ];
  return {
    date,
    title,
    owner,
    status,
    progress,
    due,
    key: null,
    url: `${TASK}${title}`,
  };
}

const STATE: DayPlanState = {
  kind: 'ready',
  plan: {
    savedAt: new Date(NOW - 600_000).toISOString(),
    items: [
      item('2026-12-04', 'Drive share link expiry', minhAnh, 'done'),
      item('2026-12-04', 'Contacts merge duplicates', tuan, 'in_progress'),
      item('2026-12-07', 'Roadmap tab icons', tuan, 'done'),
      // Promised 11:00 today and unfinished at 12:00: overdue.
      item(
        '2026-12-07',
        'Roadmap Day plan tab',
        minhAnh,
        'in_progress',
        '2026-12-07T04:00:00.000Z'
      ),
      // Promised tomorrow: not overdue.
      item(
        '2026-12-07',
        'Mail search filters',
        bao,
        'planned',
        '2026-12-08T10:00:00.000Z'
      ),
      // No due date: no promised time.
      item('2026-12-07', 'Finance budgets chart', minhAnh, 'review'),
    ],
  },
};

beforeAll(() => {
  // Radix Select measures and captures the pointer, and the router
  // scrolls; jsdom has none of them.
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(cleanup);

function renderPage(lang: 'en' | 'vi' = 'en', state: DayPlanState = STATE) {
  const t = lang === 'en' ? en : vi;
  const panels = {
    overview: <p>Overview</p>,
    tracks: <p>Tracks</p>,
    activity: <p>Activity</p>,
    releases: <p>Releases</p>,
    stack: <p>Stack</p>,
    dayplan: <DayPlanSection t={t} lang={lang} state={state} now={NOW} />,
  };
  const root = createRootRoute({
    component: () => (
      <RoadmapTabs
        label={t.tabs.label}
        labels={t.tabs}
        panels={panels}
        path="/"
      />
    ),
  });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  render(<RouterProvider router={router} />);
  return router;
}

const figure = () => screen.getByTestId('dayplan-day-pct').textContent;
const day = (label: RegExp) => screen.getByRole('button', { name: label });

async function choosePerson(name: string) {
  const trigger = screen.getByRole('combobox', { name: 'Filter by person' });
  act(() => {
    fireEvent.keyDown(trigger, { key: 'Enter' });
  });
  const option = await screen.findByRole('option', { name: new RegExp(name) });
  act(() => {
    fireEvent.click(option);
  });
  await waitFor(() => expect(trigger.textContent).toContain(name));
}

describe('Day plan journey', () => {
  it('opens the tab, picks a day and filters by person', async () => {
    const router = renderPage();
    const tab = await screen.findByRole('tab', { name: 'Day plan' });
    fireEvent.mouseDown(tab);
    fireEvent.click(tab);
    await waitFor(() => expect(router.state.location.hash).toBe('dayplan'));
    expect(tab.getAttribute('aria-selected')).toBe('true');

    // Today is selected and highlighted: 1 of 4 items done.
    const today = day(/^7 December: 25% done, 4 items$/);
    expect(today.getAttribute('aria-current')).toBe('date');
    expect(today.getAttribute('aria-pressed')).toBe('true');
    expect(
      screen.getByRole('heading', { name: 'Monday 7 December' })
    ).toBeTruthy();
    expect(figure()).toBe('25%');
    expect(screen.getByText('1 of 4 done')).toBeTruthy();
    expect(screen.getByRole('combobox').textContent).toContain('Everyone');

    // Promised times: overdue, upcoming and none.
    const row = (title: string) =>
      screen.getByText(title).closest('li') as HTMLElement;
    const overdue = row('Roadmap Day plan tab');
    expect(within(overdue).getByText('Promised')).toBeTruthy();
    expect(within(overdue).getByText('Overdue')).toBeTruthy();
    expect(overdue.querySelector('[data-overdue]')).not.toBeNull();
    const upcoming = row('Mail search filters');
    expect(within(upcoming).getByText('Promised')).toBeTruthy();
    expect(within(upcoming).queryByText('Overdue')).toBeNull();
    expect(upcoming.querySelector('time')?.getAttribute('dateTime')).toBe(
      '2026-12-08T10:00:00.000Z'
    );
    expect(
      within(row('Finance budgets chart')).queryByText('Promised')
    ).toBeNull();
    // A finished item is never overdue.
    expect(within(row('Roadmap tab icons')).queryByText('Overdue')).toBeNull();

    // Another day lists only its own items: nothing carries over.
    fireEvent.click(day(/^4 December: 50% done, 2 items$/));
    expect(figure()).toBe('50%');
    expect(screen.getByText('1 of 2 done')).toBeTruthy();
    expect(screen.queryByText('Roadmap Day plan tab')).toBeNull();

    // One person: rings and the list recalculate.
    await choosePerson('Tuấn');
    expect(figure()).toBe('0%');
    expect(screen.getByText('0 of 1 done')).toBeTruthy();
    expect(screen.queryByText('Drive share link expiry')).toBeNull();
    expect(day(/^7 December: 100% done, 1 item$/)).toBeTruthy();
    await choosePerson('Minh Anh');
    expect(figure()).toBe('100%');
    expect(day(/^7 December: 0% done, 2 items$/)).toBeTruthy();

    // Everyone again.
    await choosePerson('Everyone');
    expect(figure()).toBe('50%');

    // A day without a plan reads muted.
    expect(day(/^9 December: no plan$/).hasAttribute('data-quiet')).toBe(true);
    expect(day(/^7 December: /).hasAttribute('data-quiet')).toBe(false);

    // An empty day offers planning in Tasks.
    fireEvent.click(day(/^9 December: no plan$/));
    expect(screen.getByText('No plan for this day')).toBeTruthy();
  });

  it('keeps today in the accent when Tasks has no plan', () => {
    render(
      <DayPlanSection
        t={en}
        lang="en"
        state={{ kind: 'unavailable' }}
        now={NOW}
      />
    );
    const today = day(/^7 December: no plan$/);
    expect(today.getAttribute('aria-current')).toBe('date');
    expect(today.hasAttribute('data-today')).toBe(true);
    expect(today.hasAttribute('data-quiet')).toBe(false);
    expect(day(/^8 December: no plan$/).hasAttribute('data-quiet')).toBe(true);
  });

  it('reads in Vietnamese with the same numbers', async () => {
    renderPage('vi');
    expect(
      await screen.findByRole('tab', { name: 'Kế hoạch ngày' })
    ).toBeTruthy();
    expect(screen.getByRole('combobox').textContent).toContain('Mọi người');
    expect(figure()).toBe('25%');
    expect(screen.getByText('Xong 1/4')).toBeTruthy();
    expect(screen.getAllByText('Hẹn')).toHaveLength(2);
    expect(screen.getByText('Quá hạn')).toBeTruthy();
  });

  it('the public tab shows no plan and links staff to their page', async () => {
    renderPage('en', { kind: 'locked' });
    expect(await screen.findByText('For Tuturuuu staff')).toBeTruthy();
    const open = screen.getByRole('link', { name: /Open Day plan/ });
    expect(open.getAttribute('href')).toBe('/day-plan');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByTestId('dayplan-day-pct')).toBeNull();
  });

  it('asks a signed-out viewer to sign in with a @tuturuuu.com account', () => {
    render(
      <DayPlanSection t={en} lang="en" state={{ kind: 'signin' }} now={NOW} />
    );
    expect(
      screen.getByText('Sign in with your @tuturuuu.com account')
    ).toBeTruthy();
    expect(
      screen.getByRole('link', { name: /Sign in/ }).getAttribute('href')
    ).toBe('https://tuturuuu.com/login?returnUrl=%2Froadmap%2Fday-plan');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByTestId('dayplan-day-pct')).toBeNull();
  });

  it('refuses another account and offers to switch, in Vietnamese', () => {
    render(
      <DayPlanSection
        t={vi}
        lang="vi"
        state={{ kind: 'forbidden' }}
        now={NOW}
      />
    );
    expect(
      screen.getByText('Chỉ tài khoản @tuturuuu.com xem được kế hoạch ngày')
    ).toBeTruthy();
    expect(
      screen
        .getByRole('link', { name: /Dùng tài khoản khác/ })
        .getAttribute('href')
    ).toBe('https://tuturuuu.com/login?returnUrl=%2Froadmap%2Fvi%2Fday-plan');
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});
