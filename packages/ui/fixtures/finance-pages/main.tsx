import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AnalyticsPage from '@tuturuuu/ui/finance/analytics/analytics-page';
import BudgetsPage from '@tuturuuu/ui/finance/budgets/budgets-page';
import CategoriesTagsTabs from '@tuturuuu/ui/finance/categories-tags-tabs';
import { DebtsPage } from '@tuturuuu/ui/finance/debts';
import { FinanceRouteProvider } from '@tuturuuu/ui/finance/finance-route-context';
import RecurringTransactionsPage from '@tuturuuu/ui/finance/recurring/recurring-transactions-page';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import { NuqsAdapter } from 'nuqs/adapters/react';
import { createRoot } from 'react-dom/client';
import en from '../../../../apps/finance/messages/en.json';
import vi from '../../../../apps/finance/messages/vi.json';
import * as data from './data';
import './fixture.css';

// Query: ?page=categories|tags|recurring|budgets|analytics|debts
// &locale=vi&theme=dark&ui=classic&state=empty|loading
const params = new URLSearchParams(location.search);
const locale = params.get('locale') === 'vi' ? 'vi' : 'en';
const page = params.get('page') ?? 'categories';
const state = params.get('state');
document.documentElement.classList.toggle(
  'dark',
  params.get('theme') === 'dark'
);
// Amounts show unless ?hidden=1 (the product default is hidden).
document.cookie = `finance-confidential-mode=${params.get('hidden') === '1'};path=/`;
if (params.get('ui') !== 'classic')
  document.documentElement.dataset.ui = 'sorbet';

const routes: Array<[RegExp, unknown]> = [
  [
    /\/finance\/recurring-transactions\/upcoming/u,
    { upcomingTransactions: data.upcoming },
  ],
  [
    /\/finance\/recurring-transactions/u,
    { recurringTransactions: data.recurring },
  ],
  [/\/finance\/budgets\/status/u, data.budgetStatus],
  [/\/finance\/budgets/u, data.budgets],
  [/\/finance\/debts\/summary/u, data.debtSummary],
  [/\/finance\/debts/u, data.debts],
  [/\/finance\/charts\/income-expense-summary/u, data.incomeExpense],
  [/\/finance\/charts\/balance-trend/u, { data: data.balanceTrend }],
  [/\/finance\/charts\/categories/u, { data: data.categoryBreakdown }],
  [/\/transactions\/categories/u, data.categories],
  [/\/tags/u, data.tags],
  [/\/wallets/u, data.wallets],
];

// Empty state: every list (bare or wrapped) answers with no rows.
const emptyFor = (value: unknown): unknown =>
  Array.isArray(value)
    ? []
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value).map(([key, item]) => [
            key,
            Array.isArray(item) ? [] : item,
          ])
        )
      : value;

// No network: each request answers from the invented data above.
window.fetch = async (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input.toString();
  if (state === 'loading') return new Promise<Response>(() => {});
  const match = routes.find(([pattern]) => pattern.test(url));
  if (!match) {
    console.warn('[finance-fixture] unhandled', url);
    return Response.json([]);
  }
  return Response.json(state === 'empty' ? emptyFor(match[1]) : match[1]);
};

const client = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: Infinity } },
});

function Page() {
  const common = { wsId: 'ws', currency: 'VND' };
  switch (page) {
    case 'tags':
      return <CategoriesTagsTabs {...common} defaultTab="tags" />;
    case 'recurring':
      return <RecurringTransactionsPage {...common} />;
    case 'budgets':
      return <BudgetsPage {...common} searchParams={{}} />;
    case 'analytics':
      return <AnalyticsPage {...common} />;
    case 'debts':
      return <DebtsPage {...common} searchParams={{}} />;
    default:
      return <CategoriesTagsTabs {...common} />;
  }
}

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider
    locale={locale}
    messages={locale === 'vi' ? vi : en}
    timeZone="Asia/Ho_Chi_Minh"
  >
    <QueryClientProvider client={client}>
      <NuqsAdapter>
        <TooltipProvider>
          <FinanceRouteProvider prefix="">
            <main className="mx-auto w-full max-w-7xl p-4 md:p-6">
              <Page />
            </main>
          </FinanceRouteProvider>
        </TooltipProvider>
      </NuqsAdapter>
    </QueryClientProvider>
  </NextIntlClientProvider>
);
