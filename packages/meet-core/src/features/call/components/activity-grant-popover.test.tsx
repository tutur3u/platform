// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import {
  ActivityGrantPopover,
  type GrantPerson,
  type StartGrant,
  type UnlistedPerson,
  toggleGrantPerson,
} from './activity-grant-popover';

const a = messages.meet.call.activities;
const people: GrantPerson[] = [
  { userId: 'u1', displayName: 'Minh' },
  { userId: 'u2', displayName: 'Lan' },
];

afterEach(cleanup);

function open(
  grant: StartGrant,
  list: readonly GrantPerson[] = people,
  locale: 'en' | 'vi' = 'en',
  unlisted: readonly UnlistedPerson[] = []
) {
  const onChange = vi.fn(() => Promise.resolve());
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'en' ? messages : viMessages}
    >
      <ActivityGrantPopover
        label="Polls"
        grant={grant}
        people={list}
        unlisted={unlisted}
        onChange={onChange}
      />
    </NextIntlClientProvider>
  );
  fireEvent.click(screen.getByRole('button'));
  return onChange;
}

it('grants All without dropping the people picked one by one', () => {
  const onChange = open({ all: false, userIds: ['u2'] });
  fireEvent.click(screen.getByRole('checkbox', { name: a.grant_all }));
  expect(onChange).toHaveBeenCalledWith({ all: true, userIds: ['u2'] });
});

it('toggles one person at a time', () => {
  const onChange = open({ all: false, userIds: ['u2'] });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Minh' }));
  expect(onChange).toHaveBeenCalledWith({ all: false, userIds: ['u2', 'u1'] });
  expect(
    toggleGrantPerson({ all: false, userIds: ['u1', 'u2'] }, 'u1', false)
  ).toEqual({ all: false, userIds: ['u2'] });
});

it('covers everyone listed while All is on', () => {
  open({ all: true, userIds: [] });
  const minh = screen.getByRole('checkbox', { name: 'Minh' });
  expect(minh.getAttribute('aria-checked')).toBe('true');
  expect(minh.hasAttribute('disabled')).toBe(true);
});

it('searches a long list with a localized placeholder', () => {
  const many = Array.from({ length: 8 }, (_, n) => ({
    userId: `p${n}`,
    displayName: `Person ${n}`,
  }));
  open({ all: false, userIds: [] }, many, 'vi');
  const search = screen.getByPlaceholderText(
    viMessages.meet.call.activities.grant_search_placeholder
  );
  fireEvent.change(search, { target: { value: 'person 3' } });
  expect(screen.getAllByRole('checkbox')).toHaveLength(2);
});

it('lists everyone again once the list is too short to search', () => {
  const many = Array.from({ length: 8 }, (_, n) => ({
    userId: `p${n}`,
    displayName: `Person ${n}`,
  }));
  const tree = (list: readonly GrantPerson[]) => (
    <NextIntlClientProvider locale="en" messages={messages}>
      <ActivityGrantPopover
        label="Polls"
        grant={{ all: false, userIds: [] }}
        people={list}
        unlisted={[]}
        onChange={vi.fn(() => Promise.resolve())}
      />
    </NextIntlClientProvider>
  );
  const view = render(tree(many));
  fireEvent.click(screen.getByRole('button'));
  fireEvent.change(screen.getByPlaceholderText(a.grant_search_placeholder), {
    target: { value: 'person 3' },
  });
  expect(screen.getAllByRole('checkbox')).toHaveLength(2);
  view.rerender(tree(many.slice(0, 4)));
  expect(screen.queryByPlaceholderText(a.grant_search_placeholder)).toBeNull();
  expect(screen.getAllByRole('checkbox')).toHaveLength(5);
});

it.each(['en', 'vi'] as const)(
  'says who is not listed and why in %s',
  (locale) => {
    const copy = (locale === 'en' ? messages : viMessages).meet.call.activities;
    open({ all: false, userIds: [] }, [], locale, [
      { userId: 'h', displayName: 'Hana', reason: 'leads' },
      { userId: 'o', displayName: 'Lan', reason: 'outside' },
      { userId: 'g1', displayName: 'Gwen', reason: 'guest' },
      { userId: 'g2', displayName: 'Gia', reason: 'guest' },
    ]);
    expect(screen.getByText(copy.grant_unlisted_title)).toBeTruthy();
    const line = (text: string, names: string) =>
      screen.getByText(text.replace('{names}', names));
    line(copy.grant_unlisted_leads, 'Hana');
    line(copy.grant_unlisted_outside, 'Lan');
    line(copy.grant_unlisted_guest, 'Gwen, Gia');
    // Naming them offers no way to grant them.
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  }
);

it('adds no note when everyone else is listed', () => {
  open({ all: false, userIds: [] });
  expect(screen.queryByText(a.grant_unlisted_title)).toBeNull();
});
