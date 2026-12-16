'use client';

import { Button } from '@tuturuuu/ui/button';
import {
  SettingsSection,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { LoadingRegion, SkeletonCard } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
import { type ReactNode, useId } from 'react';
import { pageSettings } from './page-settings';
import type { MeetSettingsPageId, MeetSettingsScope } from './pages';
import { ScopeSwitch } from './scope-switch';
import { ActivitySettings } from './sections/activities';
import { ChatSettings } from './sections/chat';
import { JoiningSettings } from './sections/joining';
import { NoteSettings } from './sections/notes';
import { PermissionSettings } from './sections/permissions';
import { RoomMiraSettings } from './sections/room-mira';
import {
  type SettingSource,
  SettingSourceProvider,
  useSettingSource,
} from './setting-source';
import type { MeetSettingsSurface } from './surface';
import { useMeetingSource } from './use-meeting-source';
import { useWorkspaceSource } from './use-workspace-source';

function pageContent(page: MeetSettingsPageId, surface: MeetSettingsSurface) {
  switch (page) {
    case 'joining':
      return <JoiningSettings {...surface} />;
    case 'permissions':
      return <PermissionSettings />;
    case 'activities':
      return <ActivitySettings {...surface} />;
    case 'chat':
      return <ChatSettings {...surface} />;
    case 'notes':
      return <NoteSettings />;
    case 'room_mira':
      return <RoomMiraSettings {...surface} />;
    default:
      return null;
  }
}

/** The reason every setting on the page shares, said once above them. */
function PageReason() {
  const t = useTranslations('meet.settings.reasons');
  const { shared } = useSettingSource();
  return shared ? (
    <p
      id={shared.id}
      className="rounded-xl border bg-muted/40 px-4 py-3 text-sm md:px-5"
    >
      {t(shared.reason)}
    </p>
  ) : null;
}

function SourceState({
  source,
  children,
}: {
  source: SettingSource;
  children: ReactNode;
}) {
  const t = useTranslations('meet.settings');
  if (source.status === 'loading')
    return (
      <LoadingRegion srLabel={t('loading')}>
        <SkeletonCard />
      </LoadingRegion>
    );
  if (source.status === 'error')
    return (
      <SettingsSection>
        <SettingsSectionMessage
          tone="error"
          role="alert"
          action={
            <Button type="button" variant="outline" onClick={source.retry}>
              {t('retry')}
            </Button>
          }
        >
          {t('load_failed')}
        </SettingsSectionMessage>
      </SettingsSection>
    );
  return children;
}

/** A page whose settings belong to this meeting or to the workspace. */
export function ScopedPage({
  page,
  scope,
  surface,
  onScopeChange,
}: {
  page: MeetSettingsPageId;
  scope: MeetSettingsScope;
  surface: MeetSettingsSurface;
  onScopeChange: (scope: MeetSettingsScope) => void;
}) {
  const noticeId = useId();
  const meeting = useMeetingSource(surface, scope === 'meeting');
  const workspace = useWorkspaceSource(surface, scope === 'workspace');
  const source = scope === 'meeting' ? meeting : workspace;
  return (
    <>
      <ScopeSwitch
        surface={surface}
        scope={scope}
        onScopeChange={onScopeChange}
      />
      <SettingSourceProvider
        // Text still being typed for one scope never carries to the other.
        key={scope}
        source={source}
        settings={pageSettings(page, scope)}
        noticeId={noticeId}
      >
        <SourceState source={source}>
          <PageReason />
          {pageContent(page, surface)}
        </SourceState>
      </SettingSourceProvider>
    </>
  );
}
