import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AnalyticsPage from '@tuturuuu/ui/finance/analytics/analytics-page';
import BudgetsPage from '@tuturuuu/ui/finance/budgets/budgets-page';
import CategoriesTagsTabs from '@tuturuuu/ui/finance/categories-tags-tabs';
import { DebtsPage } from '@tuturuuu/ui/finance/debts';
import { FinanceOverviewMetrics } from '@tuturuuu/ui/finance/finance-overview-metrics';
import { FinanceRouteProvider } from '@tuturuuu/ui/finance/finance-route-context';
import { FinanceReportTranslation } from '@tuturuuu/ui/finance/overview/report-translation';
import RecurringTransactionsPage from '@tuturuuu/ui/finance/recurring/recurring-transactions-page';
import { FinanceLayoutControls } from '@tuturuuu/ui/finance/shared/finance-layout-controls';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import { NuqsAdapter } from 'nuqs/adapters/react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import en from '../../../../apps/finance/messages/en.json';
import vi from '../../../../apps/finance/messages/vi.json';
import { FinanceDisplaySettings } from '../../../../apps/finance/src/components/settings/finance/display-settings';
import * as data from './data';
import './fixture.css';

// Query: ?page=categories|tags|recurring|budgets|analytics|debts|overview|settings
// &locale=vi&theme=dark&ui=classic&state=empty|loading
// &persist=1 adds the top bar and leaves the saved display settings alone, so
// they carry across pages and reloads. &permission=denied is a viewer without
// `view_confidential_amount`.
const params = new URLSearchParams(location.search);
const locale = params.get('locale') === 'vi' ? 'vi' : 'en';
const page = params.get('page') ?? 'categories';
const state = params.get('state');
document.documentElement.classList.toggle(
  'dark',
  params.get('theme') === 'dark'
);
// Amounts show unless ?hidden=1 (the product default is hidden).
const persist = params.get('persist') === '1';
if (!persist)
  document.cookie = `finance-confidential-mode=${params.get('hidden') === '1'};path=/`;
if (params.get('ui') !== 'classic')
  document.documentElement.dataset.ui = 'sorbet';

// Excluding confidential rows changes the total, so tests can tell which
// answer is on screen.
const incomeExpense = (url: string) => ({
  ...data.incomeExpense,
  total_income: url.includes('includeConfidential=false')
    ? data.incomeWithoutConfidential
    : data.incomeWithConfidential,
});

const routes: Array<[RegExp, unknown]> = [
  [
    /\/settings\/permissions\/check/u,
    { hasPermission: params.get('permission') !== 'denied' },
  ],
  [/\/finance\/overview/u, data.overview],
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
  [/\/finance\/charts\/income-expense-summary/u, incomeExpense],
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
const answer = async (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input.toString();
  if (state === 'loading') return new Promise<Response>(() => {});
  const match = routes.find(([pattern]) => pattern.test(url));
  if (!match) {
    console.warn('[finance-fixture] unhandled', url);
    return Response.json([]);
  }
  const body = typeof match[1] === 'function' ? match[1](url) : match[1];
  return Response.json(state === 'empty' ? emptyFor(body) : body);
};

// <html data-requests="idle"> once every answer is on screen, so a browser test
// can tell a finished page from one that is still loading.
let pending = 0;
window.fetch = async (input: RequestInfo | URL) => {
  pending += 1;
  document.documentElement.dataset.requests = 'busy';
  try {
    return await answer(input);
  } finally {
    pending -= 1;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!pending) document.documentElement.dataset.requests = 'idle';
      })
    );
  }
};

const client = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: Infinity } },
});

function ReportProvider({ children }: { children: ReactNode }) {
  return (
    <FinanceReportTranslation.Provider
      value={useTranslations('finance-report')}
    >
      {children}
    </FinanceReportTranslation.Provider>
  );
}

function Overview() {
  return (
    <FinanceOverviewMetrics
      wsId="ws"
      currency="VND"
      actorId="u1"
      canRead
      canEdit
      canManage
      canViewInvoices
      canViewDescription
      canConfidential={params.get('permission') !== 'denied'}
      preset="custom"
      range={data.overviewRange}
    />
  );
}

// The Finance > General card of the settings dialog, above the page it changes.
function Settings() {
  const t = useTranslations();
  return (
    <div className="space-y-8">
      <SettingsSection className="mx-auto max-w-2xl">
        <SettingItemTab
          title={t('settings.finance.workspace_name')}
          description={t('settings.finance.workspace_name_description')}
        >
          <span className="text-muted-foreground text-sm">Orchard studio</span>
        </SettingItemTab>
        <FinanceDisplaySettings
          workspaceId="ws"
          user={{ id: 'u1' } as WorkspaceUser}
        />
      </SettingsSection>
      <Overview />
    </div>
  );
}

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
    case 'overview':
      return <Overview />;
    case 'settings':
      return <Settings />;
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
              {persist && <FinanceLayoutControls />}
              <ReportProvider>
                <Page />
              </ReportProvider>
            </main>
          </FinanceRouteProvider>
        </TooltipProvider>
      </NuqsAdapter>
    </QueryClientProvider>
  </NextIntlClientProvider>
);
