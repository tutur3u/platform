import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  DateField,
  Dialog,
  Sheet,
  TextField,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { normalizeIsoDate, resolveErrorMessage } from './financeHelpers';
import {
  FINANCE_MAX_DATE,
  FINANCE_MIN_DATE,
  isIsoDateWithinBounds,
  parseAnnualInterestRate,
  readServerFieldEntries,
} from './walletValidation';
import type { WalletInterestRatePayload } from './walletTypes';

export interface WalletInterestRateSheetProps {
  scopeKey: string;
  walletId: string;
  visible: boolean;
  locale?: Locale;
  canUpdateWallets?: boolean;
  formatDateLabel?: (isoDate: string) => string;
  describeError?: (error: unknown) => string | null | undefined;
  onPickEffectiveDate?: (
    currentIso: string | null
  ) => Promise<string | null> | string | null | void;
  onSave: (payload: WalletInterestRatePayload) => void | Promise<void>;
  onClose: () => void;
}

/**
 * Add annual interest rate form matching Flutter `WalletInterestRateForm`.
 * Parses both `.` and `,` via exact BigInt rational math and explains
 * out-of-range values (< 0.01 or > 100) right at the rate field.
 */
export function WalletInterestRateSheet(props: WalletInterestRateSheetProps) {
  return (
    <WalletInterestRateSheetContent
      key={`${props.scopeKey}:${props.walletId}`}
      {...props}
    />
  );
}

function WalletInterestRateSheetContent({
  scopeKey,
  walletId,
  visible,
  locale = 'en',
  canUpdateWallets = true,
  formatDateLabel,
  describeError,
  onPickEffectiveDate,
  onSave,
  onClose,
}: WalletInterestRateSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [rateText, setRateText] = useState('');
  const [effectiveDate, setEffectiveDate] = useState<string | null>(null);
  const [rateError, setRateError] = useState<string | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const epochRef = useRef(0);
  const pendingEpochRef = useRef(0);

  useEffect(() => {
    epochRef.current += 1;
    setRateText('');
    setEffectiveDate(null);
    setRateError(null);
    setDateError(null);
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
        if (key === 'annual_rate' || key === 'annualRate') {
          setRateError(msg);
          matchedField = true;
        } else if (key === 'effective_from' || key === 'effectiveFrom') {
          setDateError(msg);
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

  const isDirty = rateText.trim().length > 0 || effectiveDate !== null;

  const handleRequestClose = useCallback(() => {
    if (saveLock.isLocked) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  }, [saveLock.isLocked, isDirty, onClose]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleRequestClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, handleRequestClose]);

  if (!canUpdateWallets) return null;

  const handlePickDate = async () => {
    if (!onPickEffectiveDate || saveLock.isLocked) return;
    const epoch = epochRef.current;
    const picked = await onPickEffectiveDate(effectiveDate);
    if (epoch !== epochRef.current || typeof picked !== 'string') return;
    const normalized = normalizeIsoDate(picked);
    if (!normalized) {
      setDateError(m.financeInterestDateInvalid);
      return;
    }
    if (
      !isIsoDateWithinBounds(normalized, FINANCE_MIN_DATE, FINANCE_MAX_DATE)
    ) {
      setDateError(m.financeDateOutOfRange);
      return;
    }
    setDateError(null);
    setFormError(null);
    setEffectiveDate(normalized);
  };

  const handleSave = () => {
    const parsedRate = parseAnnualInterestRate(rateText);
    const normalizedDate = effectiveDate
      ? normalizeIsoDate(effectiveDate)
      : null;
    const nextRateError =
      parsedRate === null ? m.financeInterestRateInvalid : null;
    const nextDateError =
      effectiveDate !== null && normalizedDate === null
        ? m.financeInterestDateInvalid
        : normalizedDate !== null &&
            !isIsoDateWithinBounds(
              normalizedDate,
              FINANCE_MIN_DATE,
              FINANCE_MAX_DATE
            )
          ? m.financeDateOutOfRange
          : null;

    setRateError(nextRateError);
    setDateError(nextDateError);
    setFormError(null);
    if (nextRateError || nextDateError || parsedRate === null) return;

    const payload: WalletInterestRatePayload = {
      annualRate: parsedRate,
      ...(normalizedDate !== null ? { effectiveFrom: normalizedDate } : {}),
    };

    const epoch = epochRef.current;
    pendingEpochRef.current = epoch;
    saveLock.run(async () => {
      await onSave(payload);
      if (epoch !== epochRef.current) return;
      setRateText('');
      setEffectiveDate(null);
      onClose();
    });
  };

  const effectiveDisplay = effectiveDate
    ? formatDateLabel
      ? formatDateLabel(effectiveDate)
      : effectiveDate
    : null;

  return (
    <>
      <Sheet
        visible={visible}
        onClose={handleRequestClose}
        dismissDisabled={saveLock.isLocked}
        title={m.financeInterestAddRate}
        closeLabel={m.commonClose}
        testID="wallet-interest-rate-sheet"
        footer={
          <Button
            testID="wallet-interest-rate-save"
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
              testID="wallet-interest-rate-error"
              title={formError}
              tone="error"
            />
          ) : null}

          <TextField
            testID="wallet-interest-rate-input"
            label={m.financeInterestAnnualRate}
            placeholder={m.financeInterestAnnualRatePlaceholder}
            keyboardType="decimal-pad"
            editable={!saveLock.isLocked}
            value={rateText}
            errorText={rateError ?? undefined}
            onChangeText={(next) => {
              setRateError(null);
              setFormError(null);
              setRateText(next);
            }}
          />

          <DateField
            testID="wallet-interest-effective-date"
            label={m.financeInterestEffectiveDate}
            placeholder={m.financeToday}
            value={effectiveDisplay}
            errorText={dateError ?? undefined}
            disabled={saveLock.isLocked || !onPickEffectiveDate}
            onPress={() => {
              void handlePickDate();
            }}
          />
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
          setRateText('');
          setEffectiveDate(null);
          onClose();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="wallet-interest-rate-discard-dialog"
      />
    </>
  );
}
