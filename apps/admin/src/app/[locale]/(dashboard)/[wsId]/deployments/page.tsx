import { getInitialFeed } from '@/lib/deployments-feed/feed.server';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { authorizeAdminSection } from '@/lib/admin-access/gate';
import { authorizeInfrastructureAdminRequest } from '@/lib/infrastructure-admin-access';
import { getReleaseCandidates } from '@/lib/infrastructure/release-candidates.server';
import { getReleasePinBundles } from '@/lib/infrastructure/release-pin-bundle.server';
import { DeploymentsClient } from './deployments-client';
import { DeploymentsTabs } from './deployments-tabs';
import { ReleaseCandidatesPanel } from './release-candidates-panel';

export default async function DeploymentsPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  await connection();
  const access = await authorizeAdminSection({
    mode: 'read',
    root: () => authorizeInfrastructureAdminRequest('view_infrastructure'),
    section: 'deployments',
  });
  if (!access.ok) notFound();
  // The viewer pays for candidate, fence and pin reads only on the lanes tab.
  const canViewLanes = access.via === 'root';
  const params = await searchParams;
  const view = params?.view;
  const selected = Array.isArray(view) ? view[0] : view;
  const defaultFeed =
    (!selected || selected === 'all') &&
    !Object.keys(params ?? {}).some((key) => key !== 'view');
  const [t, lanes, initial] = await Promise.all([
    getTranslations('deployments'),
    access.via === 'root' && selected === 'lanes'
      ? releaseLanes(access.root.user.id)
      : null,
    defaultFeed
      ? getInitialFeed(
          access.via === 'root' ? access.root.user.id : access.userId
        )
      : undefined,
  ]);
  return (
    <div className="space-y-6">
      <h1 className="font-semibold text-2xl tracking-tight">{t('title')}</h1>
      <DeploymentsTabs
        canViewLanes={canViewLanes}
        lanes={lanes}
        initial={initial}
        viewer={access.via === 'root' ? access.root.user.id : access.userId}
      />
    </div>
  );
}

async function releaseLanes(actor: string) {
  const [operator, { available, candidates }] = await Promise.all([
    authorizeInfrastructureAdminRequest('manage_workspace_roles'),
    getReleaseCandidates(),
  ]);
  const pins = await getReleasePinBundles({
    actor,
    candidates,
    operator: operator.ok,
  });
  return (
    <div className="space-y-8">
      <DeploymentsClient canOperate={operator.ok} />
      <ReleaseCandidatesPanel available={available} {...pins} />
    </div>
  );
}
