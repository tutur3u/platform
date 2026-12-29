import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, ScrollView } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { parseTimestamp } from '../../logic/shared/timestamp';
import {
  Banner,
  Button,
  DateField,
  Dialog,
  Screen,
  ScreenStateGate,
  Select,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import {
  computeScheduleEndTimeIso,
  formatMeetLocalDateTime,
  MEET_DURATION_OPTIONS,
  parseMeetDurationValue,
  toMeetDurationValue,
} from './meetHelpers';
import type {
  MeetDurationOption,
  MeetDurationValue,
  MeetListItem,
  MeetPlanPayload,
} from './types';

export interface MeetPlanScreenProps {
  /** Account + workspace key; changing it clears draft text, chosen duration, and dialogs. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  meeting: MeetListItem | null;
  /** Default start timestamp ISO for new meetings (e.g. now + 30m from domain logic). */
  defaultStartTimeIso?: string | null;
  /** Current ISO timestamp from domain logic used to validate future start on create. */
  nowIso: string;
  canManage?: boolean;
  onSave?: (payload: MeetPlanPayload) => void | Promise<void>;
  onPickStartTime?: (
    currentIso: string | null
  ) => Promise<string | null> | void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

interface MeetPlanDraft {
  name: string;
  startTimeIso: string | null;
  durationMinutes: MeetDurationOption;
}

export function MeetPlanScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  meeting,
  defaultStartTimeIso = null,
  nowIso,
  canManage = true,
  onSave,
  onPickStartTime,
  onBack,
  onRetry,
  errorDescription,
}: MeetPlanScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const isNoPermission = status === 'no-permission';
  const isEditing = meeting !== null;
  const recordIdentity = `${scopeKey}:meet-plan:${meeting?.id ?? 'new'}`;

  const sourceDraft = useMemo<MeetPlanDraft>(
    () => ({
      name: meeting?.name ?? '',
      startTimeIso: meeting?.timeIso ?? defaultStartTimeIso,
      durationMinutes: 60,
    }),
    [meeting?.name, meeting?.timeIso, defaultStartTimeIso]
  );

  const draft = useHydratedDraft({
    source: sourceDraft,
    ready: status === 'ready',
    identity: recordIdentity,
  });
  const latestRef = useRef(draft.values);
  latestRef.current = draft.values;

  const [nameError, setNameError] = useState<string | null>(null);
  const [timeError, setTimeError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const lastIdentityRef = useRef(recordIdentity);
  const touchedFieldsRef = useRef<Set<keyof MeetPlanDraft>>(new Set());
  const epochRef = useRef(0);
  const saveEpochRef = useRef(0);

  const saveLock = useSubmitLock({
    onError: () => {
      if (saveEpochRef.current === epochRef.current) {
        setSaveError(m.commonSomethingWentWrong);
      }
    },
  });

  useEffect(() => {
    if (lastIdentityRef.current !== recordIdentity) {
      lastIdentityRef.current = recordIdentity;
      epochRef.current += 1;
      touchedFieldsRef.current = new Set();
      draft.reset(sourceDraft);
      setNameError(null);
      setTimeError(null);
      setSaveError(null);
      setConfirmDiscardOpen(false);
      return;
    }

    if (status !== 'ready') return;
    if (touchedFieldsRef.current.size === 0) {
      draft.reset(sourceDraft);
      return;
    }

    draft.setValues((prev) => ({
      name: touchedFieldsRef.current.has('name') ? prev.name : sourceDraft.name,
      startTimeIso: touchedFieldsRef.current.has('startTimeIso')
        ? prev.startTimeIso
        : sourceDraft.startTimeIso,
      durationMinutes: touchedFieldsRef.current.has('durationMinutes')
        ? prev.durationMinutes
        : sourceDraft.durationMinutes,
    }));
  }, [recordIdentity, status, sourceDraft, draft.reset, draft.setValues]);

  useEffect(() => {
    if (isNoPermission) {
      setConfirmDiscardOpen(false);
      setNameError(null);
      setTimeError(null);
      setSaveError(null);
    }
  }, [isNoPermission]);

  const durationOptions = useMemo<readonly SelectOption<MeetDurationValue>[]>(
    () =>
      MEET_DURATION_OPTIONS.map((mins) => ({
        value: toMeetDurationValue(mins),
        label: formatMessage(m.meetMinutes, { count: mins }, locale),
      })),
    [m, locale]
  );

  const startTimeLabel = useMemo(
    () => formatMeetLocalDateTime(draft.values.startTimeIso, locale),
    [draft.values.startTimeIso, locale]
  );

  const handleSave = () => {
    if (status !== 'ready' || !canManage || !onSave || saveLock.isLocked) {
      return;
    }
    const submitted = latestRef.current;
    const trimmedName = submitted.name.trim();
    if (trimmedName.length === 0) {
      setNameError(m.commonRequired);
      return;
    }

    const chosenDate = parseTimestamp(submitted.startTimeIso);
    const nowDate = parseTimestamp(nowIso);
    if (
      !chosenDate ||
      (!isEditing && (!nowDate || chosenDate.getTime() <= nowDate.getTime()))
    ) {
      setTimeError(m.meetFutureStartRequired);
      return;
    }

    setNameError(null);
    setTimeError(null);
    setSaveError(null);

    const epoch = epochRef.current;
    saveEpochRef.current = epoch;
    const scheduleEndTimeIso = isEditing
      ? undefined
      : computeScheduleEndTimeIso(chosenDate, submitted.durationMinutes);

    saveLock.run(async () => {
      await onSave({
        id: meeting?.id,
        name: trimmedName,
        startTimeIso: submitted.startTimeIso ?? chosenDate.toISOString(),
        durationMinutes: isEditing ? undefined : submitted.durationMinutes,
        scheduleEndTimeIso,
        extraFields: meeting?.extraFields,
      });
      if (epochRef.current === epoch && latestRef.current === submitted) {
        touchedFieldsRef.current = new Set();
        draft.reset(submitted);
      }
    });
  };

  const handleBack = useCallback(() => {
    if (!onBack || saveLock.isLocked) return;
    if (draft.isDirty && !isNoPermission) {
      setConfirmDiscardOpen(true);
      return;
    }
    onBack();
  }, [onBack, saveLock.isLocked, draft.isDirty, isNoPermission]);

  useEffect(() => {
    if (!onBack) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (saveLock.isLocked) return true;
        if (confirmDiscardOpen) {
          setConfirmDiscardOpen(false);
          return true;
        }
        if (draft.isDirty && !isNoPermission) {
          setConfirmDiscardOpen(true);
          return true;
        }
        onBack();
        return true;
      }
    );
    return () => subscription.remove();
  }, [
    onBack,
    saveLock.isLocked,
    confirmDiscardOpen,
    draft.isDirty,
    isNoPermission,
  ]);

  const screenTitle = isNoPermission
    ? m.meetTitle
    : isEditing
      ? m.meetEditMeeting
      : m.meetScheduleMeeting;

  return (
    <Screen
      title={screenTitle}
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
      avoidKeyboard
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={
          !isNoPermission && (meeting !== null || defaultStartTimeIso !== null)
        }
        errorBanner={errorBanner}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.meetTitle,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.meetAccessDenied,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['3'],
          }}
        >
          {saveError ? (
            <Banner
              testID="meet-plan-save-error"
              title={saveError}
              tone="error"
            />
          ) : null}

          <TextField
            testID="meet-plan-name"
            label={m.meetMeetingName}
            placeholder={m.inputPlaceholderMeetingName}
            editable={canManage && !saveLock.isLocked}
            value={draft.values.name}
            errorText={nameError ?? undefined}
            returnKeyType="done"
            onChangeText={(next) => {
              setNameError(null);
              touchedFieldsRef.current.add('name');
              draft.updateField('name', next);
            }}
          />

          <DateField
            testID="meet-plan-start-time"
            label={m.meetScheduleMeeting}
            placeholder={m.placeholderSelectDate}
            disabled={!canManage || !onPickStartTime || saveLock.isLocked}
            value={startTimeLabel}
            errorText={timeError ?? undefined}
            onPress={async () => {
              if (!onPickStartTime || saveLock.isLocked) return;
              const epoch = epochRef.current;
              const picked = await onPickStartTime(draft.values.startTimeIso);
              if (epochRef.current !== epoch) return;
              if (typeof picked === 'string') {
                setTimeError(null);
                touchedFieldsRef.current.add('startTimeIso');
                draft.updateField('startTimeIso', picked);
              }
            }}
          />

          {!isEditing ? (
            <Select<MeetDurationValue>
              testID="meet-plan-duration"
              label={m.meetDuration}
              placeholder={m.meetDuration}
              closeLabel={m.commonClose}
              disabled={!canManage || saveLock.isLocked}
              value={toMeetDurationValue(draft.values.durationMinutes)}
              options={durationOptions}
              onChange={(next) => {
                touchedFieldsRef.current.add('durationMinutes');
                draft.updateField(
                  'durationMinutes',
                  parseMeetDurationValue(next)
                );
              }}
            />
          ) : null}

          {canManage && onSave ? (
            <Button
              testID="meet-plan-save"
              label={m.commonSave}
              variant="primary"
              loading={saveLock.isLocked}
              disabled={saveLock.isLocked}
              onPress={handleSave}
              fullWidth
            />
          ) : null}
        </ScrollView>
      </ScreenStateGate>

      <Dialog
        visible={confirmDiscardOpen && !isNoPermission}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          touchedFieldsRef.current = new Set();
          draft.reset(sourceDraft);
          setConfirmDiscardOpen(false);
          onBack?.();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="meet-plan-discard-dialog"
      />
    </Screen>
  );
}
