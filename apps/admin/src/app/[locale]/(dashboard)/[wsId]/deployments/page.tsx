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

export default async function DeploymentsPage() {
  await connection();
  const access = await authorizeAdminSection({
    mode: 'read',
    root: () => authorizeInfrastructureAdminRequest('view_infrastructure'),
    section: 'deployments',
  });
  if (!access.ok) notFound();
  if (access.via === 'grant') {
    // Grantees read the feed and the timeline; lanes and pins stay root.
    const t = await getTranslations('deployments');
    return (
      <div className="space-y-6">
        <h1 className="font-semibold text-2xl tracking-tight">{t('title')}</h1>
        <DeploymentsTabs />
      </div>
    );
  }
  const viewer = access.root;
  // Actions need the root-workspace operator permission; the API routes
  // enforce it, and the page hides controls a viewer cannot use. The feed and
  // timeline tabs are read-only for everyone.
  const operator = await authorizeInfrastructureAdminRequest(
    'manage_workspace_roles'
  );
  const [t, { available, candidates }] = await Promise.all([
    getTranslations('deployments'),
    getReleaseCandidates(),
  ]);
  const pins = await getReleasePinBundles({
    actor: viewer.user.id,
    candidates,
    operator: operator.ok,
  });
  return (
    <div className="space-y-6">
      <h1 className="font-semibold text-2xl tracking-tight">{t('title')}</h1>
      <DeploymentsTabs
        lanes={
          <div className="space-y-8">
            <DeploymentsClient canOperate={operator.ok} />
            <ReleaseCandidatesPanel available={available} {...pins} />
          </div>
        }
      />
    </div>
  );
}
