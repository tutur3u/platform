import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  EmptyState,
  ErrorState,
  ListRow,
  Section,
  Sheet,
  SkeletonRows,
  Text,
  TextField,
  useSubmitLock,
  useTheme,
  type IconName,
  type ScreenStatus,
} from '../../ui';
import {
  formatTomorrowDateInZone,
  parseCustomSnoozeDate,
  sanitizeMailError,
} from './restHelpers';
import type { MailSnoozePresetHours } from './restTypes';

export interface MailSnoozeSheetProps {
  /** Account + workspace scope key; changing it resets custom inputs and closes the sheet. */
  scopeKey: string;
  mailboxId: string;
  /** Person's IANA time zone (required, no default) used to compute today and tomorrow. */
  timeZone: string;
  visible: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  canSnooze?: boolean;
  locale?: Locale;
  /** Optional clock provider for deterministic tests. */
  nowProvider?: () => Date;
  onSelectDeadline: (snoozedUntilIso: string) => void | Promise<void>;
  onRetry?: () => void;
  onClose: () => void;
}

export function MailSnoozeSheet({
  scopeKey,
  mailboxId,
  timeZone,
  visible,
  status = 'ready',
  offline = false,
  canSnooze = false,
  locale = 'en',
  nowProvider,
  onSelectDeadline,
  onRetry,
  onClose,
}: MailSnoozeSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const scopeIdentity = `${scopeKey}:${mailboxId}`;
  const activeScopeRef = useRef(scopeIdentity);
  activeScopeRef.current = scopeIdentity;
  const prevScopeRef = useRef(scopeIdentity);
  const prevVisibleRef = useRef(visible);
  const wasVisible = prevVisibleRef.current;

  const [customMode, setCustomMode] = useState(false);
  const [dateInput, setDateInput] = useState('');
  const [timeInput, setTimeInput] = useState('');
  const [customDirty, setCustomDirty] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const submitLock = useSubmitLock();

  const resetLocalState = useCallback(() => {
    setCustomMode(false);
    setDateInput('');
    setTimeInput('');
    setCustomDirty(false);
    setValidationError(null);
    setSubmitError(null);
    setConfirmDiscard(false);
  }, []);

  useEffect(() => {
    prevVisibleRef.current = visible;
    if (!visible) {
      resetLocalState();
    }
  }, [resetLocalState, visible]);

  useEffect(() => {
    if (prevScopeRef.current === scopeIdentity) return;
    prevScopeRef.current = scopeIdentity;
    resetLocalState();
    if (wasVisible && visible) {
      onClose();
    }
  }, [onClose, resetLocalState, scopeIdentity, visible, wasVisible]);

  const getNow = useCallback(
    () => (nowProvider ? nowProvider() : new Date()),
    [nowProvider]
  );

  const submitIso = useCallback(
    (iso: string) => {
      if (!canSnooze || submitLock.isLocked) return;
      const requestScope = activeScopeRef.current;
      setValidationError(null);
      setSubmitError(null);
      submitLock.run(async () => {
        try {
          await onSelectDeadline(iso);
          if (activeScopeRef.current !== requestScope) return;
          resetLocalState();
          onClose();
        } catch (error: unknown) {
          if (activeScopeRef.current !== requestScope) return;
          setSubmitError(sanitizeMailError(error, m.mailActionFailed));
        }
      });
    },
    [
      canSnooze,
      m.mailActionFailed,
      onClose,
      onSelectDeadline,
      resetLocalState,
      submitLock,
    ]
  );

  const handlePreset = (hours: MailSnoozePresetHours) => {
    const deadline = new Date(getNow().getTime() + hours * 60 * 60 * 1000);
    submitIso(deadline.toISOString());
  };

  const handleOpenCustom = () => {
    const now = getNow();
    setCustomMode(true);
    setDateInput(formatTomorrowDateInZone(now, timeZone));
    setTimeInput('09:00');
    setCustomDirty(false);
    setValidationError(null);
    setSubmitError(null);
    setConfirmDiscard(false);
  };

  const handleCustomSubmit = () => {
    const parsed = parseCustomSnoozeDate(
      dateInput,
      timeInput,
      getNow(),
      timeZone
    );
    if (!parsed) {
      setValidationError(m.mailSnoozeFuture);
      return;
    }
    submitIso(parsed.toISOString());
  };

  const handleRequestClose = () => {
    if (submitLock.isLocked) return;
    if (customMode && customDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const presets: readonly {
    hours: MailSnoozePresetHours;
    label: string;
    icon: IconName;
    testID: string;
  }[] = [
    {
      hours: 1,
      label: m.mailSnoozeHour,
      icon: 'time-outline',
      testID: 'mail-snooze-preset-1h',
    },
    {
      hours: 24,
      label: m.mailSnoozeDay,
      icon: 'today-outline',
      testID: 'mail-snooze-preset-24h',
    },
    {
      hours: 168,
      label: m.mailSnoozeWeek,
      icon: 'calendar-outline',
      testID: 'mail-snooze-preset-1w',
    },
  ];

  const renderBody = () => {
    if (status === 'no-permission') {
      return (
        <EmptyState
          testID="mail-snooze-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.mailTitle}
          description={m.mailAccessRequired}
        />
      );
    }

    if (status === 'loading') {
      return <SkeletonRows count={4} loadingLabel={m.commonLoading} />;
    }

    if (status === 'error') {
      return (
        <ErrorState
          testID="mail-snooze-error"
          title={m.mailLoadFailed}
          description={m.mailLoadFailedDescription}
          retryLabel={onRetry ? m.commonRetry : undefined}
          onRetry={onRetry}
        />
      );
    }

    if (status === 'empty') {
      return (
        <EmptyState
          testID="mail-snooze-empty"
          icon="time-outline"
          tone="blue"
          title={m.mailEmpty}
        />
      );
    }

    return (
      <View style={{ gap: theme.space['3'] }}>
        {offline ? (
          <Banner
            testID="mail-snooze-offline-banner"
            tone="offline"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
          />
        ) : null}

        {submitError ? (
          <Banner
            testID="mail-snooze-error-banner"
            tone="error"
            title={submitError}
          />
        ) : null}

        {!customMode ? (
          <Section grouped>
            {presets.map((preset) => (
              <ListRow
                key={preset.hours}
                testID={preset.testID}
                title={preset.label}
                leadingIcon={preset.icon}
                disabled={!canSnooze || submitLock.isLocked}
                divider
                onPress={() => handlePreset(preset.hours)}
              />
            ))}
            <ListRow
              testID="mail-snooze-custom-option"
              title={m.mailSnoozeCustom}
              leadingIcon="create-outline"
              disabled={!canSnooze || submitLock.isLocked}
              showChevron
              onPress={handleOpenCustom}
            />
          </Section>
        ) : (
          <View style={{ gap: theme.space['3'] }}>
            <TextField
              testID="mail-snooze-date-input"
              label={m.mailSnoozeDateLabel}
              value={dateInput}
              placeholder={m.mailSnoozeDatePlaceholder}
              editable={canSnooze && !submitLock.isLocked}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="next"
              onChangeText={(text) => {
                setDateInput(text);
                setCustomDirty(true);
                setValidationError(null);
              }}
            />
            <TextField
              testID="mail-snooze-time-input"
              label={m.mailSnoozeTimeLabel}
              value={timeInput}
              placeholder={m.mailSnoozeTimePlaceholder}
              editable={canSnooze && !submitLock.isLocked}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              errorText={validationError ?? undefined}
              onChangeText={(text) => {
                setTimeInput(text);
                setCustomDirty(true);
                setValidationError(null);
              }}
            />
          </View>
        )}
      </View>
    );
  };

  const renderFooter = () => {
    if (status !== 'ready' || !customMode) return null;

    if (confirmDiscard) {
      return (
        <View
          testID="mail-snooze-discard-confirm"
          style={{ gap: theme.space['2'] }}
        >
          <Text variant="ui-sm">{m.mailDiscardSettingsTitle}</Text>
          <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
            <Button
              testID="mail-snooze-discard-cancel"
              label={m.commonCancel}
              variant="outline"
              style={styles.flexButton}
              onPress={() => setConfirmDiscard(false)}
            />
            <Button
              testID="mail-snooze-discard-confirm-btn"
              label={m.mailDiscardSettingsAction}
              variant="destructive"
              style={styles.flexButton}
              onPress={() => {
                resetLocalState();
                onClose();
              }}
            />
          </View>
        </View>
      );
    }

    return (
      <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
        <Button
          testID="mail-snooze-custom-back"
          label={m.commonCancel}
          variant="outline"
          disabled={submitLock.isLocked}
          style={styles.flexButton}
          onPress={handleRequestClose}
        />
        <Button
          testID="mail-snooze-custom-apply"
          label={m.commonApply}
          loading={submitLock.isLocked}
          disabled={!canSnooze || submitLock.isLocked}
          style={styles.flexButton}
          onPress={handleCustomSubmit}
        />
      </View>
    );
  };

  return (
    <Sheet
      testID="mail-snooze-sheet"
      visible={visible}
      onClose={handleRequestClose}
      title={status === 'no-permission' ? m.mailTitle : m.mailSnooze}
      closeLabel={m.commonClose}
      dismissDisabled={submitLock.isLocked}
      footer={renderFooter()}
    >
      {renderBody()}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  flexButton: {
    flex: 1,
  },
});
