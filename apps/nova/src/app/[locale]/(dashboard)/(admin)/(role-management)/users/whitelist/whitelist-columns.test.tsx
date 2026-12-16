import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  usePathname: () => '/users/whitelist',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const { CustomDataTable } = await import('@/components/custom-data-table');
const { getNovaRoleColumns } = await import('./whitelist-columns');

afterEach(cleanup);

// The shared table calls the generator with one options object.
it('renders the whitelist table through the shared data table', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CustomDataTable
        columnGenerator={getNovaRoleColumns}
        count={1}
        data={[
          {
            email: 'lan@example.test',
            enabled: true,
            created_at: '2026-01-01T00:00:00Z',
          },
        ]}
      />
    </QueryClientProvider>
  );

  expect(screen.getByText('common.enabled')).toBeTruthy();
  expect(screen.getByText('lan@example.test')).toBeTruthy();
});
