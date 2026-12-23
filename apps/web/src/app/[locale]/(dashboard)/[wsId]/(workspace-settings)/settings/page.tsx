import { UserPlus } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import FeatureSummary from '@tuturuuu/ui/custom/feature-summary';
import { MiraAudienceSettings } from '@tuturuuu/ui/custom/mira-audience-settings';
import { MiraGoogleSearchSetting } from '@tuturuuu/ui/custom/mira-google-search-setting';
import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { WorkspaceDeletionSettings } from '@tuturuuu/ui/custom/workspace-deletion-settings';
import { Separator } from '@tuturuuu/ui/separator';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { getCurrentUser } from '@tuturuuu/utils/user-helper';
import {
  getPermissions,
  getSecrets,
  getWorkspace,
  verifyHasSecrets,
} from '@tuturuuu/utils/workspace-helper';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { resolveWorkspaceExternalProjectBinding } from '@/lib/external-projects/access';
import { readExternalProjectEmailPolicy } from '@/lib/external-projects/email-policy';
import { readPublicCreditsSwitch } from '@/lib/external-projects/public-credits';
import AdminTaskEmbeddings from './admin-task-embeddings';
import WorkspaceAvatarSettings from './avatar';
import BasicInfo from './basic-info';
import ExternalEmailPolicy from './external-email-policy';
import NewsletterSettings from './newsletter-settings';
import WorkspaceLogoSettings from './logo';
import ProfileLinkDefaultsSettings from './profile-link-defaults';
import PublicCreditsSettings from './public-credits-settings';
import RemoveYourself from './remove-yourself';

export const metadata: Metadata = {
  title: 'Settings',
  description:
    'Manage Settings in the Workspace Settings area of your Tuturuuu workspace.',
};

interface Props {
  params: Promise<{
    wsId: string;
  }>;
}

export default async function WorkspaceSettingsPage({ params }: Props) {
  await connection();

  const t = await getTranslations();
  const { wsId: id } = await params;

  const user = await getCurrentUser();
  const ws = await getWorkspace(id);
  if (!ws) notFound();
  const wsId = ws?.id;

  const permissions = await getPermissions({
    wsId,
  });
  if (!permissions) notFound();
  const { containsPermission } = permissions;

  const secrets = await getSecrets({ wsId });
  if (!secrets) notFound();
  const disableInvite = await verifyHasSecrets(wsId, ['DISABLE_INVITE']);

  const preventWorkspaceDeletion =
    secrets
      .find((s) => s.name === 'PREVENT_WORKSPACE_DELETION')
      ?.value?.toLowerCase() === 'true';

  const enableLogo = Boolean(
    secrets.find((s) => s.name === 'ENABLE_LOGO')?.value
  );

  const isRootWorkspace = ws?.id === ROOT_WORKSPACE_ID;
  const canManageWorkspace = containsPermission('manage_workspace_settings');
  const allowWorkspaceBasicsEdit =
    !isRootWorkspace && (Boolean(ws.personal) || canManageWorkspace);

  const enableSecurity =
    !isRootWorkspace &&
    !preventWorkspaceDeletion &&
    containsPermission('manage_workspace_security');
  const rootPermissions = await getPermissions({
    wsId: ROOT_WORKSPACE_ID,
  });
  const externalProjectBinding = enableSecurity
    ? await resolveWorkspaceExternalProjectBinding(wsId)
    : null;
  const publicCredits = await readPublicCreditsSwitch(wsId, permissions);

  return (
    <>
      <FeatureSummary
        pluralTitle={t('common.settings')}
        description={t('ws-settings.description')}
        action={
          id !== 'personal' &&
          containsPermission('manage_workspace_members') ? (
            <Link href={`/${wsId}/members`}>
              <Button className="cursor-pointer">
                <UserPlus className="h-4 w-4" />
                <span>
                  {disableInvite
                    ? t('ws-members.invite_member_disabled')
                    : t('ws-members.invite_member')}
                </span>
              </Button>
            </Link>
          ) : undefined
        }
      />
      <Separator className="my-4" />

      {!ws.personal &&
        permissions.membershipType === 'MEMBER' &&
        containsPermission('manage_sso_clients') && (
          <div className="mb-4">
            <Button variant="outline" asChild>
              <Link href={`/${wsId}/sso`}>{t('workspace-sso.title')}</Link>
            </Button>
          </div>
        )}
      <div className="grid gap-4 lg:grid-cols-2">
        <BasicInfo
          workspace={{
            ...ws,
            name: id === 'personal' ? 'Personal Workspace' : ws?.name,
          }}
          allowEdit={allowWorkspaceBasicsEdit}
          isPersonal={id === 'personal'}
        />

        <WorkspaceAvatarSettings
          user={user}
          workspace={ws}
          allowEdit={allowWorkspaceBasicsEdit}
        />

        {enableLogo && (
          <WorkspaceLogoSettings
            workspace={ws}
            allowEdit={canManageWorkspace}
          />
        )}

        {canManageWorkspace && <ProfileLinkDefaultsSettings wsId={wsId} />}

        {canManageWorkspace && (
          <div className="lg:col-span-2">
            <div className="space-y-4">
              <MiraAudienceSettings wsId={wsId} />
              <SettingsSection>
                <MiraGoogleSearchSetting wsId={wsId} />
              </SettingsSection>
            </div>
          </div>
        )}

        {canManageWorkspace && (
          <div className="lg:col-span-2">
            <NewsletterSettings wsId={wsId} />
          </div>
        )}

        {enableSecurity && externalProjectBinding?.enabled ? (
          <ExternalEmailPolicy
            canUseRootCredentials={
              rootPermissions?.containsPermission('manage_external_projects') ??
              false
            }
            initialPolicy={readExternalProjectEmailPolicy(
              externalProjectBinding.settings
            )}
            wsId={wsId}
          />
        ) : null}

        {publicCredits ? (
          <PublicCreditsSettings
            key={publicCredits.project}
            {...publicCredits}
            wsId={wsId}
          />
        ) : null}

        {id !== 'personal' && (
          <RemoveYourself workspace={ws} currentUserId={user?.id} />
        )}
        {isRootWorkspace && <AdminTaskEmbeddings />}
      </div>
      <div className="mt-8">
        <WorkspaceDeletionSettings workspace={ws} actorId={user?.id} />
      </div>
    </>
  );
}
