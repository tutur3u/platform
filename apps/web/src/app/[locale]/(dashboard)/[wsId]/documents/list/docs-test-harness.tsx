import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import enMessages from '../../../../../../../messages/en.json';
import viMessages from '../../../../../../../messages/vi.json';
import { DocsHome, type DocsHomeProps } from './docs-home';
import type { DocsListItem } from './queries';

export const MESSAGES = { en: enMessages, vi: viMessages } as const;

/** Fixed clock: Friday 4 December 2026, 10:00 local time. */
export const NOW = new Date(2026, 11, 4, 10, 0).getTime();

const hoursAgo = (hours: number) =>
  new Date(NOW - hours * 3_600_000).toISOString();

export function qaDoc(
  id: string,
  patch: Partial<DocsListItem> = {}
): DocsListItem {
  return {
    id,
    name: `QA doc ${id}`,
    content: null,
    is_public: false,
    created_at: hoursAgo(48),
    updated_at: hoursAgo(1),
    owner: { user_id: 'qa-owner', full_name: 'QA Owner' },
    owner_is_viewer: true,
    source: null,
    ...patch,
  };
}

export const QA_DOCS: DocsListItem[] = [
  qaDoc('plan', { name: 'QA weekly plan' }),
  qaDoc('sync', {
    name: 'QA sync notes',
    source: 'meeting',
    updated_at: hoursAgo(3),
  }),
  qaDoc('old', { name: 'QA archive', updated_at: hoursAgo(24 * 20) }),
];

export type HarnessOptions = Partial<DocsHomeProps> & {
  locale?: keyof typeof MESSAGES;
  onIntlError?: (error: Error) => void;
};

export function renderDocsHome({
  locale = 'en',
  onIntlError,
  ...props
}: HarnessOptions = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const view = render(
    <NextIntlClientProvider
      locale={locale}
      messages={MESSAGES[locale]}
      timeZone="Asia/Ho_Chi_Minh"
      onError={(error) => {
        if (onIntlError) onIntlError(error);
        else throw error;
      }}
    >
      <QueryClientProvider client={queryClient}>
        <DocsHome
          wsId="ws-qa"
          routeWsId="personal"
          personal
          now={NOW}
          initial={{ search: '', documents: QA_DOCS, total: QA_DOCS.length }}
          {...props}
        />
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
  return { ...view, queryClient };
}
