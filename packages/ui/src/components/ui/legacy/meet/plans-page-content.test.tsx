import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MeetTogetherPlanWithParticipants } from './page';
import { PlansPageContent } from './plans-page-content';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: { count?: number }) =>
    values?.count === undefined ? key : `${key}:${values.count}`,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/personal/plans',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('./form', () => ({ default: () => <div>plan-form</div> }));
vi.mock('./edit-plan-dialog', () => ({
  default: () => <button type="button">edit-plan</button>,
}));
vi.mock('./pagination', () => ({ default: () => <nav>pagination</nav> }));

const plan = (
  overrides: Partial<MeetTogetherPlanWithParticipants>
): MeetTogetherPlanWithParticipants =>
  ({
    id: '11111111-2222-3333-4444-555555555555',
    name: 'Planning sync',
    creator_id: 'user-1',
    description: 'Quarterly planning',
    dates: ['2026-12-01', '2026-12-02'],
    participants: [
      {
        user_id: 'user-1',
        display_name: 'Ada',
        is_guest: false,
        timeblock_count: 2,
        plan_id: 'p',
      },
    ],
    ...overrides,
  }) as MeetTogetherPlanWithParticipants;

const render_ = (props: Partial<Parameters<typeof PlansPageContent>[0]> = {}) =>
  render(
    <PlansPageContent
      locale="en"
      page={1}
      pageSize={9}
      path="/plans"
      plans={[plan({})]}
      totalCount={1}
      user={{ id: 'user-1' }}
      {...props}
    />
  );

describe('Plans page', () => {
  it('offers edit only to the creator', () => {
    const { unmount } = render_();
    expect(screen.getByText('edit-plan')).toBeTruthy();
    unmount();

    render_({ user: { id: 'someone-else' } });
    expect(screen.queryByText('edit-plan')).toBeNull();
  });
});
