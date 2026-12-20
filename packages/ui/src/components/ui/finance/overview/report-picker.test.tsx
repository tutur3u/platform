import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { WorkspaceVisibilityProvider } from '../../../../hooks/use-workspace-visibility';
import { CategoryScope } from './report-picker';
import { FinanceReportTranslation } from './report-translation';

const settings = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api/finance', () => ({
  getFinanceReportSettings: settings,
}));

it('separates settings by signed-in actor and withholds the manager switch after account change', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: 300000 } },
  });
  settings
    .mockResolvedValueOnce({
      available: true,
      canManage: true,
      defaultValue: true,
      override: null,
    })
    .mockResolvedValueOnce({
      available: true,
      canManage: false,
      defaultValue: true,
      override: null,
    });
  const page = (actor: string) => (
    <QueryClientProvider client={client}>
      <WorkspaceVisibilityProvider actorId={actor}>
        <FinanceReportTranslation.Provider value={(key) => key}>
          <CategoryScope
            wsId="workspace"
            categoryId="category"
            disabled={false}
            onChange={vi.fn()}
          />
        </FinanceReportTranslation.Provider>
      </WorkspaceVisibilityProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(page('first'));
  expect(await screen.findByRole('switch')).toBeInTheDocument();
  expect(
    client.getQueryData([
      'finance-report-settings',
      'workspace',
      'first',
      'category',
      undefined,
    ])
  ).toMatchObject({ canManage: true });
  rerender(page('second'));
  await waitFor(() =>
    expect(
      client.getQueryData([
        'finance-report-settings',
        'workspace',
        'second',
        'category',
        undefined,
      ])
    ).toMatchObject({ canManage: false })
  );
  expect(screen.queryByRole('switch')).toBeNull();
});
