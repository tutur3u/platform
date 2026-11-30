import { Rocket, RotateCcw } from '@tuturuuu/icons';
import { OpsPageHeader } from '@tuturuuu/ui/custom/ops';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatUtcTime } from '@/lib/fleet/format';
import { authorizeInfrastructureAdminRequest } from '@/lib/infrastructure-admin-access';
import { getProductionStatus } from '@/lib/production-status/production-status.server';
import { enforceInfrastructureRootWorkspace } from '../enforce-infrastructure-root';
import { ProductionProjects } from './production-projects';
import {
  ProductionSummary,
  type ProductionTranslator,
} from './production-summary';

export const metadata: Metadata = {
  title: 'Production',
  description:
    'What every production project serves, and how far it is from main.',
};

interface Props {
  params: Promise<{ wsId: string }>;
}

const linkButtonClassName =
  'inline-flex h-9 items-center gap-2 rounded-md border border-border bg-background px-3 font-medium text-sm hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4';

export default async function ProductionStatusPage({ params }: Props) {
  await connection();
  const { wsId } = await params;
  await enforceInfrastructureRootWorkspace(wsId);
  const viewer = await authorizeInfrastructureAdminRequest(
    'view_infrastructure'
  );
  if (!viewer.ok) notFound();

  const [snapshot, rawT, locale] = await Promise.all([
    getProductionStatus(),
    getTranslations('production-status'),
    getLocale(),
  ]);
  const t: ProductionTranslator = (key, values) =>
    rawT(key as never, values as never);
  const now = new Date(snapshot.generatedAt);

  return (
    <div className="space-y-4">
      <OpsPageHeader
        actions={
          <Link className={linkButtonClassName} href={`/${wsId}/production`}>
            <RotateCcw />
            {t('refresh')}
          </Link>
        }
        icon={<Rocket />}
        meta={
          <span>{t('snapshot', { time: formatUtcTime(now, locale) })}</span>
        }
        title={t('title')}
      />
      <ProductionSummary locale={locale} snapshot={snapshot} t={t} />
      <ProductionProjects locale={locale} snapshot={snapshot} t={t} />
    </div>
  );
}
