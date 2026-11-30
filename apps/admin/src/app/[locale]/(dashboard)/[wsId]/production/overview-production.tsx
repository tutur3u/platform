import { getLocale, getTranslations } from 'next-intl/server';
import { getProductionStatus } from '@/lib/production-status/production-status.server';
import {
  ProductionSummary,
  type ProductionTranslator,
} from './production-summary';

/** The production headline and tiles on the admin overview. */
export async function OverviewProduction({ wsId }: { wsId: string }) {
  const [snapshot, locale, rawT] = await Promise.all([
    getProductionStatus(),
    getLocale(),
    getTranslations('production-status'),
  ]);
  const t: ProductionTranslator = (key, values) =>
    rawT(key as never, values as never);
  return (
    <ProductionSummary
      boardHref={`/${wsId}/production`}
      locale={locale}
      snapshot={snapshot}
      t={t}
    />
  );
}

export function OverviewProductionSkeleton() {
  return (
    <div aria-busy="true" className="space-y-3">
      <div className="h-16 animate-pulse rounded-lg border border-border bg-muted/40" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {Array.from({ length: 5 }, (_, index) => (
          <div
            className="h-20 animate-pulse rounded-lg border border-border bg-muted/40"
            key={index}
          />
        ))}
      </div>
    </div>
  );
}
