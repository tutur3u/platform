import { Tabs, TabsContent, TabsList, TabsTrigger } from '@tuturuuu/ui/tabs';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { authorizeAdminSection } from '@/lib/admin-access/gate';
import { authorizeInfrastructureAdminRequest } from '@/lib/infrastructure-admin-access';
import { getReleaseCandidates } from '@/lib/infrastructure/release-candidates.server';
import { getReleasePinBundles } from '@/lib/infrastructure/release-pin-bundle.server';
import { DeploymentFeed } from './deployment-feed';
import { DeploymentsClient } from './deployments-client';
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
    // Grantees read the deployment feed only; lanes and pins stay root.
    const t = await getTranslations('deployments');
    return (
      <div className="space-y-6">
        <h1 className="font-semibold text-2xl tracking-tight">{t('title')}</h1>
        <DeploymentFeed />
      </div>
    );
  }
  const viewer = access.root;
  // Actions need the root-workspace operator permission; the API routes
  // enforce it, and the page hides controls a viewer cannot use. The feed tab
  // is read-only for everyone.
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
      <Tabs defaultValue="all">
        <TabsList>
          <TabsTrigger value="all">{t('tabs.all')}</TabsTrigger>
          <TabsTrigger value="lanes">{t('tabs.lanes')}</TabsTrigger>
        </TabsList>
        <TabsContent value="all" className="mt-6">
          <DeploymentFeed />
        </TabsContent>
        <TabsContent value="lanes" className="mt-6">
          <div className="space-y-8">
            <DeploymentsClient canOperate={operator.ok} />
            <ReleaseCandidatesPanel available={available} {...pins} />
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
