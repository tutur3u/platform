import { Info } from '@tuturuuu/icons';
import { getSecrets } from '@tuturuuu/utils/workspace-helper';
import type { Metadata } from 'next';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import WorkspaceWrapper from '@/components/workspace-wrapper';
import {
  WorkspaceFeatureForbiddenGate,
  WorkspaceFeatureNoticeGate,
} from '@/components/feature-gate/workspace-feature-gate';
import {
  canAccessStaffParentPortal,
  canManageParentPortal,
  isEasyParentPortalEnabledForWorkspace,
} from '@/lib/parent-portal-access';
import { getContactsWorkspacePermissions } from '@/lib/workspace';
import { ParentPortalTabs } from './parent-portal-tabs';

export const metadata: Metadata = {
  title: 'Parent portal',
  description: 'Verify guardians and choose what each family can see.',
};

interface PageProps {
  params: Promise<{ locale: string; wsId: string }>;
}

export default async function ParentPortalPage({ params }: PageProps) {
  await connection();

  return (
    <WorkspaceWrapper params={params}>
      {async ({ wsId, isPersonal }) => {
        const t = await getTranslations('parent-portal');
        if (isPersonal) {
          return (
            <WorkspaceFeatureNoticeGate
              description={t('personal_description')}
              icon={<Info className="h-7 w-7" />}
              title={t('title')}
            />
          );
        }
        const permissions = await getContactsWorkspacePermissions(wsId);
        // Staff who may see no kind of item get "no access", not "disabled".
        if (!canAccessStaffParentPortal(permissions)) {
          return (
            <WorkspaceFeatureForbiddenGate
              description={t('no_access_description')}
              title={t('no_access_title')}
            />
          );
        }

        // The sidebar hides this page when the portal is off, but a direct URL
        // must say so too instead of showing a workspace with no families.
        const enabled = await isEasyParentPortalEnabledForWorkspace({
          isPersonal,
          permissions,
          secrets: (await getSecrets({ forceAdmin: true, wsId })) ?? [],
          wsId,
        });
        if (!enabled) {
          return (
            <WorkspaceFeatureNoticeGate
              description={t('disabled_description')}
              icon={<Info className="h-7 w-7" />}
              title={t('disabled_title')}
            />
          );
        }

        return (
          <div className="container mx-auto px-4 py-6 md:px-8">
            <div className="space-y-2">
              <h1 className="font-semibold text-2xl">{t('title')}</h1>
              <p className="text-muted-foreground text-sm">
                {t('description')}
              </p>
            </div>
            <div className="mt-6">
              <ParentPortalTabs
                canManage={canManageParentPortal(permissions)}
                wsId={wsId}
              />
            </div>
          </div>
        );
      }}
    </WorkspaceWrapper>
  );
}
