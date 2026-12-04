'use client';

import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  getWorkspaceMeetSettings,
  InternalApiError,
  updateWorkspaceMeetSettings,
  type WorkspaceMeetSettingsPayload,
} from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import {
  SettingsSection,
  SettingsSectionFooter,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import {
  FadeIn,
  LoadingRegion,
  Skeleton,
  skeletonClassName,
  SkeletonLine,
} from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ProactiveMiraFields } from '../call/components/proactive-mira-fields';
import { LiveModelRow } from '../meeting-ai-settings/live-model-row';
import {
  effectiveRoomDefaults,
  PLATFORM_ROOM_DEFAULTS,
  storedRoomDefaults,
} from './settings';
import {
  ActivityVisibilitySelect,
  MEET_SETTINGS_SECTIONS,
  type MeetSettingsValues,
  PresetSwitch,
  RoomLanguageSelect,
  RoomSizeSelect,
} from './workspace-meet-settings-fields';

const key = (wsId: string) => ['meet-workspace-settings', wsId];

export type MeetSettingsDraft = {
  revision: number;
  values: MeetSettingsValues;
};

function valuesOf(settings: WorkspaceMeetSettingsPayload): MeetSettingsValues {
  return {
    roomDefaults: effectiveRoomDefaults(settings.roomDefaults),
    roomMiraEnabled: settings.roomMiraEnabled,
  };
}

const PLATFORM_VALUES: MeetSettingsValues = {
  roomDefaults: { ...PLATFORM_ROOM_DEFAULTS },
  roomMiraEnabled: true,
};

function isForbidden(error: unknown) {
  return (
    error instanceof InternalApiError &&
    (error as { status?: unknown }).status === 403
  );
}

const same = (a: MeetSettingsValues, b: MeetSettingsValues) =>
  JSON.stringify([storedRoomDefaults(a.roomDefaults), a.roomMiraEnabled]) ===
  JSON.stringify([storedRoomDefaults(b.roomDefaults), b.roomMiraEnabled]);

const sectionTitlePlaceholder = (
  <span className={cn(skeletonClassName, 'block h-6 w-32')} />
);

function SettingsSwitchPlaceholder({ hint = false }: { hint?: boolean }) {
  return (
    <SettingItemTab
      title={<SkeletonLine barClassName="w-32" />}
      description={hint ? <SkeletonLine barClassName="w-3/4" /> : undefined}
      layout="compact"
    >
      {/* oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor */}
      <Skeleton className="h-5 w-9 rounded-full" />
    </SettingItemTab>
  );
}

/**
 * Workspace-wide Meet defaults panel for the canonical settings dialog. Every
 * meeting starts from these presets; a host's change in a call wins for that
 * meeting. Only workspace settings managers see this tab, and the API checks
 * the same permission.
 */
export function WorkspaceMeetSettingsPanel({
  wsId,
  draft: savedDraft,
  onDraftChange,
}: {
  wsId: string;
  draft?: MeetSettingsDraft | null;
  onDraftChange?: (draft: MeetSettingsDraft | null) => void;
}) {
  const t = useTranslations('meet.workspace_settings');
  const client = useQueryClient();
  const query = useQuery({
    queryKey: key(wsId),
    queryFn: () => getWorkspaceMeetSettings(wsId),
    retry: false,
  });
  const [localDraft, setLocalDraft] = useState<MeetSettingsDraft | null>(null);
  const draft = onDraftChange ? savedDraft : localDraft;
  const setDraft = onDraftChange ?? setLocalDraft;
  const mutationKey = [...key(wsId), 'save'];
  const pending = useIsMutating({ mutationKey }) > 0;
  const save = useMutation({
    mutationKey,
    mutationFn: (values: MeetSettingsValues) =>
      updateWorkspaceMeetSettings(wsId, {
        roomDefaults: storedRoomDefaults(values.roomDefaults),
        roomMiraEnabled: values.roomMiraEnabled,
      }),
    onSuccess: (next) => {
      client.setQueryData(key(wsId), next);
      setDraft(null);
      toast.success(t('saved'));
    },
    onError: () => toast.error(t('save_failed')),
  });

  if (query.isPending)
    return (
      <LoadingRegion srLabel={t('loading')}>
        <div aria-hidden="true" className="space-y-8">
          <SettingsSection title={sectionTitlePlaceholder}>
            {MEET_SETTINGS_SECTIONS.joining.map((name) => (
              <SettingsSwitchPlaceholder
                key={name}
                hint={name === 'allowAnonymousGuests'}
              />
            ))}
            <SettingsSwitchPlaceholder hint />
            <SettingItemTab
              title={<SkeletonLine barClassName="w-32" />}
              controlWidth="sm"
            >
              <Skeleton className="h-9 w-full" />
            </SettingItemTab>
          </SettingsSection>
          <SettingsSection
            title={sectionTitlePlaceholder}
            description={
              <span className={cn(skeletonClassName, 'block h-5 w-64')} />
            }
          >
            {MEET_SETTINGS_SECTIONS.media.map((name) => (
              <SettingsSwitchPlaceholder key={name} />
            ))}
          </SettingsSection>
          <SettingsSection title={sectionTitlePlaceholder}>
            <SettingItemTab
              title={<SkeletonLine barClassName="w-32" />}
              controlWidth="md"
            >
              <Skeleton className="h-9 w-full" />
            </SettingItemTab>
            <SettingsSwitchPlaceholder />
            <SettingItemTab
              title={<SkeletonLine barClassName="w-32" />}
              controlWidth="md"
            >
              <Skeleton className="h-9 w-full" />
            </SettingItemTab>
            <SettingsSwitchPlaceholder hint />
            <SettingsSwitchPlaceholder hint />
          </SettingsSection>
          <SettingsSection title={sectionTitlePlaceholder}>
            <SettingsSwitchPlaceholder hint />
            <SettingItemTab
              title={<SkeletonLine barClassName="w-32" />}
              controlWidth="sm"
            >
              <Skeleton className="h-9 w-full" />
            </SettingItemTab>
          </SettingsSection>
          <SettingsSection title={sectionTitlePlaceholder}>
            {MEET_SETTINGS_SECTIONS.records.map((name) => (
              <SettingsSwitchPlaceholder key={name} />
            ))}
            <SettingsSectionFooter>
              <Skeleton className="h-9 w-28" />
              <Skeleton className="h-9 w-16" />
            </SettingsSectionFooter>
          </SettingsSection>
        </div>
      </LoadingRegion>
    );
  const forbidden = isForbidden(query.error);
  if (query.isError)
    return (
      <SettingsSection>
        <SettingsSectionMessage
          tone="error"
          action={
            forbidden ? undefined : (
              <Button variant="outline" onClick={() => void query.refetch()}>
                {t('retry')}
              </Button>
            )
          }
        >
          {t(forbidden ? 'forbidden' : 'load_failed')}
        </SettingsSectionMessage>
      </SettingsSection>
    );

  const saved = valuesOf(query.data);
  const values =
    draft && draft.revision === query.data.revision ? draft.values : saved;
  const set = (next: Partial<MeetSettingsValues['roomDefaults']>) =>
    setDraft({
      revision: query.data.revision,
      values: { ...values, roomDefaults: { ...values.roomDefaults, ...next } },
    });
  const presetSwitch = (
    name: (typeof MEET_SETTINGS_SECTIONS)[keyof typeof MEET_SETTINGS_SECTIONS][number]
  ) => (
    <PresetSwitch
      key={name}
      name={name}
      checked={values.roomDefaults[name]}
      disabled={pending}
      onChange={(checked) => set({ [name]: checked })}
    />
  );

  const form = (
    <form
      className="space-y-8"
      onSubmit={(event) => {
        event.preventDefault();
        if (!pending && !same(values, saved)) save.mutate(values);
      }}
    >
      <SettingsSection title={t('sections.joining')}>
        {MEET_SETTINGS_SECTIONS.joining.map(presetSwitch)}
        <PresetSwitch
          name="viewersByDefault"
          checked={values.roomDefaults.viewersByDefault}
          disabled={pending}
          onChange={(viewersByDefault) => set({ viewersByDefault })}
        />
        <RoomSizeSelect
          value={values.roomDefaults.maxParticipants}
          disabled={pending}
          onChange={(maxParticipants) => set({ maxParticipants })}
        />
      </SettingsSection>
      <SettingsSection
        title={t('sections.media')}
        description={t('sections.media_hint')}
      >
        {MEET_SETTINGS_SECTIONS.media.map(presetSwitch)}
      </SettingsSection>
      <SettingsSection title={t('sections.activities')}>
        <ActivityVisibilitySelect
          value={values.roomDefaults.advancedTools}
          disabled={pending}
          onChange={(advancedTools) => set({ advancedTools })}
        />
        <PresetSwitch
          name="navigationAutoAccept"
          checked={values.roomDefaults.navigationAutoAccept}
          disabled={pending}
          onChange={(navigationAutoAccept) => set({ navigationAutoAccept })}
        />
        <RoomLanguageSelect
          value={values.roomDefaults.assistantLanguage}
          disabled={pending}
          onChange={(assistantLanguage) => set({ assistantLanguage })}
        />
        <PresetSwitch
          name="roomMiraEnabled"
          checked={values.roomMiraEnabled}
          disabled={pending}
          onChange={(roomMiraEnabled) =>
            setDraft({
              revision: query.data.revision,
              values: { ...values, roomMiraEnabled },
            })
          }
        />
        <LiveModelRow />
      </SettingsSection>
      <SettingsSection title={t('sections.mira_proactive')}>
        <ProactiveMiraFields
          values={values.roomDefaults}
          disabled={pending || !values.roomMiraEnabled}
          onChange={set}
        />
      </SettingsSection>
      <SettingsSection title={t('sections.records')}>
        {MEET_SETTINGS_SECTIONS.records.map(presetSwitch)}
        <SettingsSectionFooter>
          <Button
            type="button"
            variant="ghost"
            disabled={pending || same(values, PLATFORM_VALUES)}
            onClick={() =>
              setDraft({
                revision: query.data.revision,
                values: PLATFORM_VALUES,
              })
            }
          >
            {t('reset')}
          </Button>
          <Button type="submit" disabled={pending || same(values, saved)}>
            {t(pending ? 'saving' : 'save')}
          </Button>
        </SettingsSectionFooter>
      </SettingsSection>
    </form>
  );
  return <FadeIn>{form}</FadeIn>;
}

/**
 * Standalone layout wrapper around WorkspaceMeetSettingsPanel.
 */
export function WorkspaceMeetSettingsPage({ wsId }: { wsId: string }) {
  const t = useTranslations('meet.workspace_settings');
  return (
    <div className="mx-auto max-w-3xl space-y-8 px-4 py-6 md:px-10 md:py-10">
      <div className="space-y-1">
        <h1 className="font-semibold text-2xl tracking-tight">{t('title')}</h1>
        <p className="text-muted-foreground text-sm">{t('description')}</p>
      </div>
      <WorkspaceMeetSettingsPanel wsId={wsId} />
    </div>
  );
}
