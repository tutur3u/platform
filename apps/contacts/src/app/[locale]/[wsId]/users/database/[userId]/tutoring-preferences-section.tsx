'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api';
import {
  TUTORING_LEARNER_NOTE_MAX_LENGTH,
  type TutoringLearnerPreferences,
  type TutoringLearnerPreferencesResponse,
  updateTutoringLearnerPreferences,
} from '@tuturuuu/internal-api/tutoring-learner-preferences';
import { Button } from '@tuturuuu/ui/button';
import {
  SettingsSection,
  SettingsSectionFooter,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { Textarea } from '@tuturuuu/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { campusConfirmations } from '../../tutoring/tutoring-campus-cache';
import {
  tutoringLearnerPreferencesKey,
  useTutoringLearnerPreferences,
} from '../../tutoring/use-tutoring-learner-preferences';

/** Monday first, as staff read a week; values stay JavaScript weekdays. */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;
const CLASS_CAMPUS = '__class__';

export type TutoringPreferencesView =
  | { kind: 'hidden' }
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'read_only'; data: TutoringLearnerPreferencesResponse }
  | { kind: 'editable'; data: TutoringLearnerPreferencesResponse };

/**
 * One state for the section. Members without tutoring access, workspaces with
 * tutoring off and databases without the preferences table show nothing.
 */
export function resolveTutoringPreferencesView(query: {
  data?: TutoringLearnerPreferencesResponse;
  error: unknown;
  isPending: boolean;
}): TutoringPreferencesView {
  if (query.data) {
    if (!query.data.available) return { kind: 'hidden' };
    return query.data.canEdit
      ? { kind: 'editable', data: query.data }
      : { kind: 'read_only', data: query.data };
  }
  if (query.error) {
    return query.error instanceof InternalApiError &&
      [403, 404].includes(query.error.status)
      ? { kind: 'hidden' }
      : { kind: 'error' };
  }
  return query.isPending ? { kind: 'loading' } : { kind: 'hidden' };
}

export function TutoringPreferencesSection({
  wsId,
  userId,
}: {
  wsId: string;
  userId: string;
}) {
  const t = useTranslations('ws-tutoring');
  const query = useTutoringLearnerPreferences(wsId, userId);
  const view = resolveTutoringPreferencesView(query);

  switch (view.kind) {
    case 'hidden':
      return null;
    case 'loading':
      return (
        <SettingsSection title={t('learner_section_title')}>
          <div className="h-40 animate-pulse rounded-xl bg-muted" />
        </SettingsSection>
      );
    case 'error':
      return (
        <SettingsSection title={t('learner_section_title')}>
          <SettingsSectionMessage
            action={
              <Button
                onClick={() => void query.refetch()}
                size="sm"
                variant="outline"
              >
                {t('retry')}
              </Button>
            }
            tone="error"
          >
            {t('learner_load_failed')}
          </SettingsSectionMessage>
        </SettingsSection>
      );
    case 'read_only':
    case 'editable':
      return (
        <TutoringPreferencesForm
          // A saved or refetched value starts a fresh draft.
          key={JSON.stringify(view.data.preferences)}
          canEdit={view.kind === 'editable'}
          data={view.data}
          userId={userId}
          wsId={wsId}
        />
      );
    default: {
      const unreachable: never = view;
      return unreachable;
    }
  }
}

function TutoringPreferencesForm({
  canEdit,
  data,
  userId,
  wsId,
}: {
  canEdit: boolean;
  data: TutoringLearnerPreferencesResponse;
  userId: string;
  wsId: string;
}) {
  const t = useTranslations('ws-tutoring');
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<TutoringLearnerPreferences>(
    data.preferences
  );
  const save = useMutation({
    mutationFn: (preferences: TutoringLearnerPreferences) =>
      updateTutoringLearnerPreferences(wsId, userId, preferences),
    onSuccess: (result) => {
      // Cancel before eviction so late replies cannot restore a prior campus.
      void queryClient.cancelQueries({
        queryKey: ['tutoring-sessions', wsId],
        predicate: (query) => query.queryKey[3] === 'campus',
      });
      campusConfirmations.forget(wsId, userId);
      queryClient.setQueryData(
        tutoringLearnerPreferencesKey(wsId, userId),
        (current: TutoringLearnerPreferencesResponse | undefined) =>
          current ? { ...current, preferences: result.preferences } : current
      );
      void queryClient.invalidateQueries({
        queryKey: ['tutoring-queue', wsId],
      });
      void queryClient.invalidateQueries({
        queryKey: ['tutoring-sessions', wsId],
      });
      toast.success(t('learner_saved'));
    },
    onError: (error) =>
      toast.error(
        error instanceof InternalApiError &&
          error.code === 'TUTORING_UNKNOWN_CAMPUS'
          ? t('learner_unknown_campus')
          : t('learner_save_failed')
      ),
  });
  const disabled = !canEdit || save.isPending;
  const changed = JSON.stringify(draft) !== JSON.stringify(data.preferences);

  return (
    <SettingsSection
      description={canEdit ? undefined : t('learner_read_only')}
      title={t('learner_section_title')}
    >
      <SettingItemTab
        controlWidth="md"
        description={
          data.campusChoices.length ? undefined : t('learner_campus_no_options')
        }
        title={t('learner_campus')}
      >
        <Select
          disabled={disabled || !data.campusChoices.length}
          onValueChange={(value) =>
            setDraft({
              ...draft,
              campusLabel: value === CLASS_CAMPUS ? null : value,
            })
          }
          value={draft.campusLabel ?? CLASS_CAMPUS}
        >
          <SelectTrigger aria-label={t('learner_campus')} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={CLASS_CAMPUS}>
              {t('learner_campus_class_default')}
            </SelectItem>
            {data.campusChoices.map((label) => (
              <SelectItem key={label} value={label}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingItemTab>

      <SettingItemTab
        description={t('learner_weekdays_description')}
        layout="stacked"
        title={t('learner_weekdays')}
      >
        <ToggleGroup
          aria-label={t('learner_weekdays')}
          className="flex-wrap justify-start"
          disabled={disabled}
          onValueChange={(values: string[]) =>
            setDraft({
              ...draft,
              availableWeekdays: values.map(Number).sort((a, b) => a - b),
            })
          }
          type="multiple"
          value={draft.availableWeekdays.map(String)}
          variant="outline"
        >
          {WEEKDAYS.map((day) => (
            <ToggleGroupItem key={day} value={String(day)}>
              {t(`policy_weekday_${day}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </SettingItemTab>

      <SettingItemTab
        description={t('learner_skip_absence_description')}
        title={t('learner_skip_absence')}
      >
        <Switch
          aria-label={t('learner_skip_absence')}
          checked={draft.skipAbsenceMakeUp}
          disabled={disabled}
          onCheckedChange={(checked) =>
            setDraft({ ...draft, skipAbsenceMakeUp: checked })
          }
        />
      </SettingItemTab>

      <SettingItemTab layout="stacked" title={t('learner_note')}>
        <Textarea
          aria-label={t('learner_note')}
          disabled={disabled}
          maxLength={TUTORING_LEARNER_NOTE_MAX_LENGTH}
          onChange={(event) =>
            setDraft({ ...draft, note: event.target.value || null })
          }
          placeholder={t('learner_note_placeholder')}
          value={draft.note ?? ''}
        />
      </SettingItemTab>

      {canEdit ? (
        <SettingsSectionFooter>
          <Button
            disabled={!changed || save.isPending}
            onClick={() => save.mutate(draft)}
            size="sm"
          >
            {t('learner_save')}
          </Button>
        </SettingsSectionFooter>
      ) : null}
    </SettingsSection>
  );
}
