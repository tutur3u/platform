import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  EmptyState,
  ErrorState,
  Section,
  Sheet,
  SkeletonRows,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { resolveLabelHue } from './organizeHelpers';
import type { MailLabelRecord } from './organizeTypes';
import {
  computeInitialLabelStates,
  computeLabelDiffChanges,
  filterEditableCustomLabels,
  nextLabelTriState,
  sanitizeMailError,
} from './restHelpers';
import type {
  MailLabelChange,
  MailLabelTarget,
  MailLabelTriState,
} from './restTypes';

export interface MailLabelPickerSheetProps {
  /** Account + workspace scope key; changing it drops draft choices and late responses. */
  scopeKey: string;
  mailboxId: string;
  visible: boolean;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** All mailbox labels; system labels are filtered out automatically. */
  labels: readonly MailLabelRecord[];
  /** One target (message/thread in reader) or multiple targets (bulk selection). */
  targets: readonly MailLabelTarget[];
  /** Verified permission to add or remove labels (`owner`, `admin`, or `sender`). */
  canEditLabels?: boolean;
  readOnlySnapshot?: boolean;
  onApplyChanges: (changes: readonly MailLabelChange[]) => void | Promise<void>;
  onRetry?: () => void;
  onClose: () => void;
}

export function MailLabelPickerSheet({
  scopeKey,
  mailboxId,
  visible,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  labels,
  targets,
  canEditLabels = false,
  readOnlySnapshot = false,
  onApplyChanges,
  onRetry,
  onClose,
}: MailLabelPickerSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const editableLabels = useMemo(
    () => filterEditableCustomLabels(labels),
    [labels]
  );

  const ownerScopeKey = `${scopeKey}:${mailboxId}`;
  const activeScopeRef = useRef(ownerScopeKey);
  activeScopeRef.current = ownerScopeKey;
  const prevOwnerScopeRef = useRef(ownerScopeKey);
  const prevVisibleRef = useRef(visible);
  const wasVisible = prevVisibleRef.current;

  const [sessionTargetIds, setSessionTargetIds] = useState<readonly string[]>(
    () => targets.map((t) => t.id)
  );
  const [preservedTargets, setPreservedTargets] =
    useState<readonly MailLabelTarget[]>(targets);

  const effectiveTargets = useMemo(() => {
    if (sessionTargetIds.length === 0) return targets;
    const byId = new Map<string, MailLabelTarget>();
    for (const prev of preservedTargets) {
      byId.set(prev.id, prev);
    }
    for (const live of targets) {
      byId.set(live.id, live);
    }
    const resolved: MailLabelTarget[] = [];
    for (const id of sessionTargetIds) {
      const match = byId.get(id);
      if (match) resolved.push(match);
    }
    return resolved.length > 0 ? resolved : preservedTargets;
  }, [preservedTargets, sessionTargetIds, targets]);

  const initialStates = useMemo(
    () => computeInitialLabelStates(editableLabels, effectiveTargets),
    [editableLabels, effectiveTargets]
  );

  /**
   * Stores only user-touched overrides so fresh target data updates untouched
   * labels automatically while preserving the person's in-progress toggles.
   */
  const [draftOverrides, setDraftOverrides] = useState<
    Record<string, MailLabelTriState>
  >({});
  const draftOverridesRef = useRef(draftOverrides);
  draftOverridesRef.current = draftOverrides;
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const submitLock = useSubmitLock();

  const resetLocalState = useCallback(() => {
    setDraftOverrides({});
    setSubmitError(null);
    setConfirmDiscard(false);
  }, []);

  useEffect(() => {
    prevVisibleRef.current = visible;
    if (!wasVisible && visible) {
      resetLocalState();
      setSessionTargetIds(targets.map((t) => t.id));
      setPreservedTargets(targets);
    } else if (wasVisible && !visible) {
      resetLocalState();
    }
  }, [resetLocalState, targets, visible, wasVisible]);

  useEffect(() => {
    if (visible && targets.length > 0) {
      setPreservedTargets((prev) => {
        const merged = new Map<string, MailLabelTarget>();
        for (const item of prev) merged.set(item.id, item);
        for (const item of targets) merged.set(item.id, item);
        return Array.from(merged.values());
      });
    }
  }, [targets, visible]);

  useEffect(() => {
    if (prevOwnerScopeRef.current === ownerScopeKey) return;
    prevOwnerScopeRef.current = ownerScopeKey;
    resetLocalState();
    setSessionTargetIds(targets.map((t) => t.id));
    setPreservedTargets(targets);
    if (wasVisible && visible) {
      onClose();
    }
  }, [onClose, ownerScopeKey, resetLocalState, targets, visible, wasVisible]);

  const currentStates = useMemo(() => {
    const merged: Record<string, MailLabelTriState> = {};
    for (const label of editableLabels) {
      merged[label.id] =
        draftOverrides[label.id] ?? initialStates[label.id] ?? 'unchecked';
    }
    return merged;
  }, [draftOverrides, editableLabels, initialStates]);

  const pendingChanges = useMemo(
    () => computeLabelDiffChanges(editableLabels, initialStates, currentStates),
    [currentStates, editableLabels, initialStates]
  );

  const isDirty = pendingChanges.length > 0;
  const canToggle =
    status === 'ready' &&
    canEditLabels &&
    !readOnlySnapshot &&
    effectiveTargets.length > 0 &&
    !submitLock.isLocked;

  const handleToggleLabel = (labelId: string) => {
    if (!canToggle) return;
    const initial = initialStates[labelId] ?? 'unchecked';
    const current = currentStates[labelId] ?? initial;
    const next = nextLabelTriState(current, initial);
    setSubmitError(null);
    setConfirmDiscard(false);
    setDraftOverrides((prev) => {
      if (next === initial) {
        const copy = { ...prev };
        delete copy[labelId];
        return copy;
      }
      return { ...prev, [labelId]: next };
    });
  };

  const handleApply = () => {
    if (!canToggle || !isDirty) return;
    const requestScope = activeScopeRef.current;
    const changesToSubmit = [...pendingChanges];
    const submittedOverrides = { ...draftOverridesRef.current };
    setSubmitError(null);
    submitLock.run(async () => {
      try {
        await onApplyChanges(changesToSubmit);
        if (activeScopeRef.current !== requestScope) return;
        const current = draftOverridesRef.current;
        const unchanged =
          Object.keys(current).length ===
            Object.keys(submittedOverrides).length &&
          Object.keys(submittedOverrides).every(
            (key) => current[key] === submittedOverrides[key]
          );
        if (unchanged) {
          resetLocalState();
          onClose();
        }
      } catch (error: unknown) {
        if (activeScopeRef.current !== requestScope) return;
        setSubmitError(sanitizeMailError(error, m.mailActionFailed));
      }
    });
  };

  const handleRequestClose = () => {
    if (submitLock.isLocked) return;
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const safeErrorBanner = errorBanner
    ? sanitizeMailError(errorBanner, m.mailActionFailed)
    : null;

  const hasSavedLabels = editableLabels.length > 0;
  const effectiveStatus: ScreenStatus =
    status === 'ready' && !hasSavedLabels ? 'empty' : status;

  const sheetTitle = status === 'no-permission' ? m.mailTitle : m.mailLabels;

  const renderBody = () => {
    if (status === 'no-permission') {
      return (
        <EmptyState
          testID="mail-label-picker-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.mailTitle}
          description={m.mailAccessRequired}
        />
      );
    }

    if (
      offline &&
      !hasSavedLabels &&
      (effectiveStatus === 'empty' || effectiveStatus === 'error')
    ) {
      return (
        <EmptyState
          testID="mail-label-picker-offline"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      );
    }

    if (effectiveStatus === 'loading' && !(offline && hasSavedLabels)) {
      return <SkeletonRows count={4} loadingLabel={m.commonLoading} />;
    }

    if (effectiveStatus === 'error' && !(offline && hasSavedLabels)) {
      return (
        <ErrorState
          testID="mail-label-picker-error"
          title={m.mailLoadFailed}
          description={m.mailLoadFailedDescription}
          retryLabel={onRetry ? m.commonRetry : undefined}
          onRetry={onRetry}
        />
      );
    }

    if (effectiveStatus === 'empty') {
      return (
        <EmptyState
          testID="mail-label-picker-empty"
          icon="pricetag-outline"
          tone="blue"
          title={m.mailNoCustomLabels}
        />
      );
    }

    return (
      <View style={{ gap: theme.space['3'] }}>
        {effectiveTargets.length > 1 ? (
          <Text testID="mail-label-picker-count" variant="small" tone="muted">
            {formatMessage(
              m.mailSelectionCount,
              { count: effectiveTargets.length },
              locale
            )}
          </Text>
        ) : null}

        {offline ? (
          <Banner
            testID="mail-label-picker-offline-banner"
            tone="offline"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
          />
        ) : null}

        {readOnlySnapshot ? (
          <Banner
            testID="mail-label-picker-readonly-banner"
            tone="info"
            title={m.mailSettingsReadOnly}
          />
        ) : null}

        {safeErrorBanner ? (
          <Banner
            testID="mail-label-picker-error-banner"
            tone="error"
            title={safeErrorBanner}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        ) : null}

        {submitError ? (
          <Banner
            testID="mail-label-picker-submit-error"
            tone="error"
            title={submitError}
          />
        ) : null}

        <Section grouped>
          {editableLabels.map((label, idx) => {
            const state = currentStates[label.id] ?? 'unchecked';
            const hue = resolveLabelHue(label.color);
            const checkedValue =
              state === 'indeterminate' ? 'mixed' : state === 'checked';
            const isChecked = state === 'checked';
            const isMixed = state === 'indeterminate';

            return (
              <Pressable
                key={label.id}
                testID={`mail-label-picker-row-${label.id}`}
                disabled={!canToggle}
                accessibilityRole="checkbox"
                accessibilityLabel={
                  isMixed ? `${label.name}, ${m.mailLabelPartial}` : label.name
                }
                accessibilityState={{
                  checked: checkedValue,
                  disabled: !canToggle,
                }}
                onPress={() => handleToggleLabel(label.id)}
                style={({ pressed }) => [
                  styles.labelRow,
                  {
                    minHeight: theme.mobile.listRowMinHeight,
                    paddingHorizontal: theme.space['4'],
                    paddingVertical: theme.space['3'],
                    gap: theme.space['3'],
                    borderBottomWidth:
                      idx < editableLabels.length - 1
                        ? StyleSheet.hairlineWidth
                        : 0,
                    borderBottomColor: theme.colors.border,
                    backgroundColor: pressed
                      ? theme.colors.hover
                      : 'transparent',
                    opacity: canToggle ? 1 : 0.45,
                  },
                ]}
              >
                <View
                  testID={`mail-label-picker-checkbox-${label.id}`}
                  style={[
                    styles.checkboxBox,
                    {
                      borderRadius: theme.radius.sm,
                      borderColor:
                        isChecked || isMixed
                          ? theme.colors.primary
                          : theme.colors.fieldStroke,
                      backgroundColor: isChecked
                        ? theme.colors.primary
                        : isMixed
                          ? theme.colors.accent
                          : theme.colors.surface,
                    },
                  ]}
                  accessible={false}
                >
                  {isChecked ? (
                    <Ionicons
                      name="checkmark"
                      size={15}
                      color={theme.colors.primaryForeground}
                      accessible={false}
                      importantForAccessibility="no"
                    />
                  ) : isMixed ? (
                    <Ionicons
                      name="remove"
                      size={15}
                      color={theme.colors.primary}
                      accessible={false}
                      importantForAccessibility="no"
                    />
                  ) : null}
                </View>

                <View
                  accessible={false}
                  style={[styles.dot, { backgroundColor: theme.hues[hue].ink }]}
                />

                <Text variant="ui" style={styles.flexText} numberOfLines={1}>
                  {label.name}
                </Text>

                {isMixed ? (
                  <Badge
                    testID={`mail-label-picker-partial-${label.id}`}
                    label={m.mailLabelPartial}
                    tone="neutral"
                    calm
                  />
                ) : null}
              </Pressable>
            );
          })}
        </Section>
      </View>
    );
  };

  const renderFooter = () => {
    if (status !== 'ready' || !hasSavedLabels) return null;

    if (confirmDiscard) {
      return (
        <View
          testID="mail-label-picker-discard-confirm"
          style={{ gap: theme.space['2'] }}
        >
          <Text variant="ui-sm">{m.mailDiscardLabelChangesTitle}</Text>
          <Text variant="body-sm" tone="muted">
            {m.mailDiscardLabelChangesDescription}
          </Text>
          <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
            <Button
              testID="mail-label-picker-discard-cancel"
              label={m.commonCancel}
              variant="outline"
              style={styles.flexButton}
              onPress={() => setConfirmDiscard(false)}
            />
            <Button
              testID="mail-label-picker-discard-confirm-btn"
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

    if (!canEditLabels || readOnlySnapshot) {
      return (
        <Button
          testID="mail-label-picker-close-btn"
          label={m.commonClose}
          variant="outline"
          fullWidth
          onPress={onClose}
        />
      );
    }

    return (
      <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
        <Button
          testID="mail-label-picker-cancel"
          label={m.commonCancel}
          variant="outline"
          disabled={submitLock.isLocked}
          style={styles.flexButton}
          onPress={handleRequestClose}
        />
        <Button
          testID="mail-label-picker-apply"
          label={m.commonApply}
          loading={submitLock.isLocked}
          disabled={!canToggle || !isDirty}
          style={styles.flexButton}
          onPress={handleApply}
        />
      </View>
    );
  };

  return (
    <Sheet
      testID="mail-label-picker-sheet"
      visible={visible}
      onClose={handleRequestClose}
      title={sheetTitle}
      closeLabel={m.commonClose}
      dismissDisabled={submitLock.isLocked}
      footer={renderFooter()}
    >
      {renderBody()}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  checkboxBox: {
    width: 22,
    height: 22,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  flexText: {
    flex: 1,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  flexButton: {
    flex: 1,
  },
});
