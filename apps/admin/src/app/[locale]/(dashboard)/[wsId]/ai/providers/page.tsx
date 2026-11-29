import { aiProviderAdminEnabled } from '@/lib/infrastructure/ai-provider-admin-flag';
import { KeyRound } from '@tuturuuu/icons';
import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { Separator } from '@tuturuuu/ui/separator';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { enforceInfrastructureRootWorkspace } from '../../enforce-infrastructure-root';
import { AiProvidersClient } from './ai-providers-client';

export const metadata: Metadata = {
  description: 'Manage platform AI provider credentials.',
  title: 'AI Providers',
};

interface Props {
  params: Promise<{ wsId: string }>;
}

export default async function InfrastructureAiProvidersPage({ params }: Props) {
  await connection();
  if (!aiProviderAdminEnabled()) notFound();

  const { wsId } = await params;
  await enforceInfrastructureRootWorkspace(wsId);

  const user = await getSatelliteAppSessionUser('infra');
  if (!user) notFound();

  const permissions = await getPermissions({
    user,
    wsId: ROOT_WORKSPACE_ID,
  });
  if (!permissions || permissions.withoutPermission('view_infrastructure')) {
    notFound();
  }

  const t = await getTranslations('ai-providers-admin');
  // The API enforces the same permission; this only shapes the controls.
  const canManage = permissions.containsPermission('manage_workspace_secrets');

  return (
    <>
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-primary" />
          <h1 className="font-semibold text-2xl tracking-tight">
            {t('title')}
          </h1>
        </div>
        <p className="max-w-3xl text-muted-foreground">{t('description')}</p>
      </div>
      <Separator className="my-4" />
      <div className="max-w-3xl">
        <AiProvidersClient canManage={canManage} />
      </div>
    </>
  );
}
