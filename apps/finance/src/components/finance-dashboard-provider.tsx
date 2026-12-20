'use client';

import { FinanceRouteProvider } from '@tuturuuu/ui/finance/finance-route-context';
import { FinanceReportTranslation } from '@tuturuuu/ui/finance/overview/report-translation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

export function FinanceDashboardProvider({
  children,
}: {
  children: ReactNode;
}) {
  const translate = useTranslations('finance-report');
  return (
    <FinanceRouteProvider prefix="">
      <FinanceReportTranslation.Provider value={translate}>
        {children}
      </FinanceReportTranslation.Provider>
    </FinanceRouteProvider>
  );
}
