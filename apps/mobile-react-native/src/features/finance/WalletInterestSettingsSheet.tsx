import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  compareCalendarDates,
  parseDateKey,
} from '../../logic/shared/zonedTime';
import {
  Banner,
  Button,
  DateField,
  Dialog,
  IconButton,
  Select,
  Sheet,
  useSubmitLock,
  useTheme,
  type SelectOption,
} from '../../ui';
import {
  normalizeIsoDate,
  resolveErrorMessage,
  useScopedDraft,
} from './financeHelpers';
import {
  FINANCE_MAX_DATE,
  FINANCE_MIN_DATE,
  isIsoDateWithinBounds,
  readServerFieldEntries,
} from './walletValidation';
import type {
  WalletInterestConfigData,
  WalletInterestProvider,
  WalletInterestSettingsPayload,
  WalletInterestTier,
} from './walletTypes';

export interface WalletInterestSettingsSheetProps {
  scopeKey: string;
  walletId: string;
  visible: boolean;
  config: WalletInterestConfigData | null;
  locale?: Locale;
  canUpdateWallets?: boolean;
  formatDateLabel?: (isoDate: string) => string;
  describeError?: (error: unknown) => string | null | undefined;
  onPickStartDate?: (
    currentIso: string | null
  ) => Promise<string | null> | string | null | void;
  onPickEndDate?: (
    currentIso: string | null,
    minIso: string | null
  ) => Promise<string | null> | string | null | void;
  onSave: (payload: WalletInterestSettingsPayload) => void | Promise<void>;
  onClose: () => void;
}

interface SettingsDraft {
  provider: WalletInterestProvider;
  tier: WalletInterestTier;
  startDate: string | null;
  endDate: string | null;
}

/**
 * Enable / edit wallet interest settings matching Flutter `WalletInterestForm`.
 */
export function WalletInterestSettingsSheet(
  props: WalletInterestSettingsSheetProps
) {
  return (
    <WalletInterestSettingsSheetContent
      key={`${props.scopeKey}:${props.walletId}`}
      {...props}
    />
  );
}

function WalletInterestSettingsSheetContent({
  scopeKey,
  walletId,
  visible,
  config,
  locale = 'en',
  canUpdateWallets = true,
  formatDateLabel,
  describeError,
  onPickStartDate,
  onPickEndDate,
  onSave,
  onClose,
}: WalletInterestSettingsSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [startError, setStartError] = useState<string | null>(null);
  const [endError, setEndError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const epochRef = useRef(0);
  const pendingEpochRef = useRef(0);
  const isEditing = config !== null;
  const identity = `${scopeKey}:${walletId}:${visible ? (isEditing ? 'edit' : 'enable') : 'closed'}`;

  const sourceDraft = useMemo<SettingsDraft>(
    () => ({
      provider: config?.provider ?? 'momo',
      tier: config?.tier ?? 'standard',
      startDate: normalizeIsoDate(config?.trackingStartDate),
      endDate: normalizeIsoDate(config?.trackingEndDate),
    }),
    [config]
  );

  const draft = useScopedDraft({
    source: sourceDraft,
    ready: visible && canUpdateWallets,
    identity,
  });

  const latestRef = useRef(draft.values);
  latestRef.current = draft.values;

  useEffect(() => {
    epochRef.current += 1;
    setStartError(null);
    setEndError(null);
    setFormError(null);
    setConfirmDiscardOpen(false);
  }, [scopeKey, walletId, visible]);

  useEffect(
    () => () => {
      epochRef.current += 1;
    },
    []
  );

  const saveLock = useSubmitLock({
    onError: (err) => {
      if (pendingEpochRef.current !== epochRef.current) return;
      let matchedField = false;
      for (const [key, msg] of readServerFieldEntries(err)) {
        if (key === 'tracking_start_date' || key === 'trackingStartDate') {
          setStartError(msg);
          matchedField = true;
        } else if (key === 'tracking_end_date' || key === 'trackingEndDate') {
          setEndError(msg);
          matchedField = true;
        }
      }
      if (!matchedField) {
        setFormError(
          resolveErrorMessage(err, describeError, m.commonSomethingWentWrong)
        );
      }
    },
  });

  const handleRequestClose = useCallback(() => {
    if (saveLock.isLocked) return;
    if (draft.isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  }, [saveLock.isLocked, draft.isDirty, onClose]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleRequestClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, handleRequestClose]);

  if (!canUpdateWallets) return null;

  const providerOptions: readonly SelectOption<WalletInterestProvider>[] = [
    { value: 'momo', label: 'MoMo' },
    { value: 'zalopay', label: 'ZaloPay' },
  ];

  const tierOptions: readonly SelectOption<WalletInterestTier>[] = [
    { value: 'standard', label: m.financeInterestStandard },
    { value: 'gold', label: m.financeInterestGold },
    { value: 'diamond', label: m.financeInterestDiamond },
  ];

  const handlePickStart = async () => {
    if (!onPickStartDate || saveLock.isLocked) return;
    const epoch = epochRef.current;
    const picked = await onPickStartDate(draft.values.startDate);
    if (epoch !== epochRef.current || typeof picked !== 'string') return;
    const normalized = normalizeIsoDate(picked);
    if (!normalized) {
      setStartError(m.financeInterestDateInvalid);
      return;
    }
    if (
      !isIsoDateWithinBounds(normalized, FINANCE_MIN_DATE, FINANCE_MAX_DATE)
    ) {
      setStartError(m.financeDateOutOfRange);
      return;
    }
    setStartError(null);
    setFormError(null);
    draft.updateField('startDate', normalized);
    if (draft.values.endDate) {
      const startDate = parseDateKey(normalized);
      const endDate = parseDateKey(draft.values.endDate);
      if (
        startDate &&
        endDate &&
        compareCalendarDates(endDate, startDate) < 0
      ) {
        draft.updateField('endDate', null);
        setEndError(null);
      }
    }
  };

  const handlePickEnd = async () => {
    if (!onPickEndDate || saveLock.isLocked) return;
    const epoch = epochRef.current;
    const picked = await onPickEndDate(
      draft.values.endDate,
      draft.values.startDate
    );
    if (epoch !== epochRef.current || typeof picked !== 'string') return;
    const normalized = normalizeIsoDate(picked);
    if (!normalized) {
      setEndError(m.financeInterestDateInvalid);
      return;
    }
    if (
      !isIsoDateWithinBounds(normalized, FINANCE_MIN_DATE, FINANCE_MAX_DATE)
    ) {
      setEndError(m.financeDateOutOfRange);
      return;
    }
    if (draft.values.startDate) {
      const startDate = parseDateKey(draft.values.startDate);
      const endDate = parseDateKey(normalized);
      if (
        startDate &&
        endDate &&
        compareCalendarDates(endDate, startDate) < 0
      ) {
        setEndError(m.financeBudgetEndAfterStart);
        return;
      }
    }
    setEndError(null);
    setFormError(null);
    draft.updateField('endDate', normalized);
  };

  const handleSave = () => {
    const submitted = latestRef.current;
    const startIso = submitted.startDate
      ? normalizeIsoDate(submitted.startDate)
      : null;
    const endIso =
      isEditing && submitted.endDate
        ? normalizeIsoDate(submitted.endDate)
        : null;

    let nextStartError: string | null = null;
    let nextEndError: string | null = null;

    if (submitted.startDate && !startIso) {
      nextStartError = m.financeInterestDateInvalid;
    } else if (
      startIso &&
      !isIsoDateWithinBounds(startIso, FINANCE_MIN_DATE, FINANCE_MAX_DATE)
    ) {
      nextStartError = m.financeDateOutOfRange;
    }
    if (isEditing && submitted.endDate && !endIso) {
      nextEndError = m.financeInterestDateInvalid;
    } else if (
      endIso &&
      !isIsoDateWithinBounds(endIso, FINANCE_MIN_DATE, FINANCE_MAX_DATE)
    ) {
      nextEndError = m.financeDateOutOfRange;
    } else if (startIso && endIso) {
      const s = parseDateKey(startIso);
      const e = parseDateKey(endIso);
      if (s && e && compareCalendarDates(e, s) < 0) {
        nextEndError = m.financeBudgetEndAfterStart;
      }
    }

    setStartError(nextStartError);
    setEndError(nextEndError);
    setFormError(null);
    if (nextStartError || nextEndError) return;

    const payload: WalletInterestSettingsPayload = {
      mode: isEditing ? 'update' : 'enable',
      provider: submitted.provider,
      tier: submitted.provider === 'zalopay' ? submitted.tier : null,
      trackingStartDate: startIso,
      trackingEndDate: isEditing ? endIso : null,
    };

    const epoch = epochRef.current;
    pendingEpochRef.current = epoch;
    saveLock.run(async () => {
      await onSave(payload);
      if (epoch !== epochRef.current) return;
      draft.reset(submitted);
      onClose();
    });
  };

  const startValueLabel = draft.values.startDate
    ? formatDateLabel
      ? formatDateLabel(draft.values.startDate)
      : draft.values.startDate
    : null;
  const endValueLabel = draft.values.endDate
    ? formatDateLabel
      ? formatDateLabel(draft.values.endDate)
      : draft.values.endDate
    : null;

  return (
    <>
      <Sheet
        visible={visible}
        onClose={handleRequestClose}
        dismissDisabled={saveLock.isLocked}
        title={isEditing ? m.financeInterestSettings : m.financeInterestEnable}
        closeLabel={m.commonClose}
        testID="wallet-interest-settings-sheet"
        footer={
          <Button
            testID="wallet-interest-settings-save"
            label={m.commonSave}
            variant="primary"
            loading={saveLock.isLocked}
            disabled={saveLock.isLocked}
            onPress={handleSave}
            fullWidth
          />
        }
      >
        <View style={{ gap: theme.space['3'] }}>
          {formError ? (
            <Banner
              testID="wallet-interest-settings-error"
              title={formError}
              tone="error"
            />
          ) : null}

          {!isEditing ? (
            <Select<WalletInterestProvider>
              testID="wallet-interest-provider-select"
              label={m.financeInterestProvider}
              placeholder={m.financeInterestProvider}
              closeLabel={m.commonClose}
              disabled={saveLock.isLocked}
              value={draft.values.provider}
              options={providerOptions}
              onChange={(next) => draft.updateField('provider', next)}
            />
          ) : null}

          {draft.values.provider === 'zalopay' ? (
            <Select<WalletInterestTier>
              testID="wallet-interest-tier-select"
              label={m.financeInterestTier}
              placeholder={m.financeInterestTier}
              closeLabel={m.commonClose}
              disabled={saveLock.isLocked}
              value={draft.values.tier}
              options={tierOptions}
              onChange={(next) => draft.updateField('tier', next)}
            />
          ) : null}

          <View style={[styles.dateRow, { gap: theme.space['2'] }]}>
            <View style={styles.flex}>
              <DateField
                testID="wallet-interest-start-date"
                label={m.financeStartDate}
                placeholder={m.financeInterestWalletCreation}
                value={startValueLabel}
                errorText={startError ?? undefined}
                disabled={saveLock.isLocked || !onPickStartDate}
                onPress={() => {
                  void handlePickStart();
                }}
              />
            </View>
            {draft.values.startDate ? (
              <IconButton
                testID="wallet-interest-clear-start"
                icon="close"
                accessibilityLabel={m.financeInterestClearStart}
                disabled={saveLock.isLocked}
                onPress={() => {
                  setStartError(null);
                  draft.updateField('startDate', null);
                }}
                style={styles.clearDateBtn}
              />
            ) : null}
          </View>

          {isEditing ? (
            <View style={[styles.dateRow, { gap: theme.space['2'] }]}>
              <View style={styles.flex}>
                <DateField
                  testID="wallet-interest-end-date"
                  label={m.financeEndDate}
                  placeholder={m.financeInterestOngoing}
                  value={endValueLabel}
                  errorText={endError ?? undefined}
                  disabled={saveLock.isLocked || !onPickEndDate}
                  onPress={() => {
                    void handlePickEnd();
                  }}
                />
              </View>
              {draft.values.endDate ? (
                <IconButton
                  testID="wallet-interest-clear-end"
                  icon="close"
                  accessibilityLabel={m.financeInterestClearEnd}
                  disabled={saveLock.isLocked}
                  onPress={() => {
                    setEndError(null);
                    draft.updateField('endDate', null);
                  }}
                  style={styles.clearDateBtn}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      </Sheet>

      <Dialog
        visible={confirmDiscardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          draft.reset(sourceDraft);
          onClose();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="wallet-interest-settings-discard-dialog"
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  dateRow: { flexDirection: 'row', alignItems: 'flex-end' },
  clearDateBtn: { marginBottom: 2 },
});
