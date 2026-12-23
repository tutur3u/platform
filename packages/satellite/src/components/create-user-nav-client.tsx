'use client';

import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { useParams } from 'next/navigation';
import type { ComponentType } from 'react';
import SharedUserNavClient from './user-nav-client';

interface CreateUserNavClientConfig {
  appName: string;
  ttrUrl: string;
  externalSettingsHost?: boolean;
  SettingsDialog?: ComponentType<{
    /** Web app origin used for account tabs that open the web dialog. */
    centralUrl: string;
    wsId?: string;
    user: WorkspaceUser | null;
  }>;
}

export interface UserNavClientProps {
  user: WorkspaceUser | null;
  locale: string | undefined;
  hideMetadata?: boolean;
  loading?: boolean;
}

export function createUserNavClient({
  appName,
  ttrUrl,
  externalSettingsHost,
  SettingsDialog,
}: CreateUserNavClientConfig) {
  return function CustomUserNavClient({
    user,
    locale,
    hideMetadata = false,
    loading = false,
  }: UserNavClientProps) {
    const params = useParams();
    const wsId = params?.wsId as string | undefined;

    return (
      <SharedUserNavClient
        user={user}
        locale={locale}
        hideMetadata={hideMetadata}
        loading={loading}
        appName={appName}
        ttrUrl={ttrUrl}
        externalSettingsHost={externalSettingsHost}
        settingsDialog={
          user && SettingsDialog ? (
            <SettingsDialog centralUrl={ttrUrl} wsId={wsId} user={user} />
          ) : undefined
        }
      />
    );
  };
}
