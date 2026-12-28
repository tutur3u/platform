import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it } from 'vitest';
import en from '../../../../../../../../apps/finance/messages/en.json';
import vi from '../../../../../../../../apps/finance/messages/vi.json';
import { SubscriptionClassEndNotices } from './subscription-class-end-notice';

afterEach(cleanup);

it.each(['en', 'vi'])('explains excluded lessons in %s', (locale) => {
  const notice = (editableGroupIds: string[]) => (
    <NextIntlClientProvider
      locale={locale}
      messages={locale === 'vi' ? vi : en}
    >
      <SubscriptionClassEndNotices
        wsId="workspace"
        groups={[
          { workspace_user_groups: { id: 'group', name: 'Algebra' } },
          { workspace_user_groups: { id: 'other', name: 'Geometry' } },
        ]}
        selected={['group', 'other']}
        endDates={{ group: '2028-02-29', other: '2028-01-01' }}
        editableGroupIds={editableGroupIds}
      />
    </NextIntlClientProvider>
  );
  const { rerender } = render(notice([]));
  const message = screen.getAllByRole('status')[0]?.textContent;
  expect(message).toContain('Algebra');
  expect(message).toMatch(
    locale === 'vi' ? /29 tháng 2.*2028/ : /February 29, 2028/
  );
  expect(message).toContain(
    locale === 'vi'
      ? 'không được tính vào hóa đơn'
      : 'excluded from this invoice'
  );
  expect(screen.queryByRole('link')).toBeNull();

  rerender(notice(['group']));
  expect(screen.getByText(/Geometry/)).toBeTruthy();
  expect(screen.queryByRole('link', { name: /Geometry/ })).toBeNull();
  const link = screen.getByRole('link', { name: /Algebra/ });
  expect(link.getAttribute('href')).toMatch(
    /\/workspace\/users\/groups\/group\/schedule$/
  );
});
