import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, View } from 'react-native';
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
  ScreenStateGate,
  Sheet,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  defaultMonthStartIso,
  defaultTodayIso,
  normalizeIsoDate,
  resolveErrorMessage,
  useScopedDraft,
} from './financeHelpers';
import type { CustomDateRangeValue } from './walletTypes';

export interface CustomDateRangeBounds {
  readonly minDate: string;
  readonly maxDate: string;
}

export interface CustomDateRangeSheetProps {
  /** Account + workspace scope; changes reset state and ignore late answers. */
  scopeKey: string;
  /** Optional record context (e.g. walletId) that also resets local draft. */
  contextKey?: string;
  visible: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  locale?: Locale;
  initialStartDate?: string | null;
  initialEndDate?: string | null;
  minDateIso?: string;
  maxDateIso?: string;
  todayIso?: string;
  formatDateLabel?: (isoDate: string) => string;
  describeError?: (error: unknown) => string | null | undefined;
  onPickStartDate?: (
    currentIso: string,
    bounds: CustomDateRangeBounds
  ) => Promise<string | null> | string | null | void;
  onPickEndDate?: (
    currentIso: string,
    bounds: CustomDateRangeBounds
  ) => Promise<string | null> | string | null | void;
  onApply: (range: CustomDateRangeValue) => void | Promise<void>;
  onClose: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

interface RangeDraft {
  startDate: string;
  endDate: string;
}

const DEFAULT_MIN_DATE = '1900-01-01';
const DEFAULT_MAX_DATE = '2100-12-31';

function isWithinBounds(iso: string, minIso: string, maxIso: string): boolean {
  const value = parseDateKey(iso);
  const min = parseDateKey(minIso);
  const max = parseDateKey(maxIso);
  if (!value || !min || !max) return false;
  return (
    compareCalendarDates(value, min) >= 0 &&
    compareCalendarDates(value, max) <= 0
  );
}

/**
 * Custom date range picker matching Flutter `transaction_custom_range_sheet.dart`.
 * Used by transaction filtering and wallet historical interest calculation.
 */
export function CustomDateRangeSheet(props: CustomDateRangeSheetProps) {
  return (
    <CustomDateRangeSheetContent
      key={`${props.scopeKey}:${props.contextKey ?? ''}`}
      {...props}
    />
  );
}

function CustomDateRangeSheetContent({
  scopeKey,
  contextKey = '',
  visible,
  status = 'ready',
  offline = false,
  locale = 'en',
  initialStartDate,
  initialEndDate,
  minDateIso = DEFAULT_MIN_DATE,
  maxDateIso = DEFAULT_MAX_DATE,
  todayIso,
  formatDateLabel,
  describeError,
  onPickStartDate,
  onPickEndDate,
  onApply,
  onClose,
  onRetry,
  errorDescription,
}: CustomDateRangeSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [endError, setEndError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const epochRef = useRef(0);
  const pendingEpochRef = useRef(0);
  const identity = `${scopeKey}:${contextKey}:${visible ? 'open' : 'closed'}`;

  const fallbackToday = useMemo(
    () => normalizeIsoDate(todayIso) ?? defaultTodayIso(),
    [todayIso]
  );
  const fallbackMonthStart = useMemo(
    () => defaultMonthStartIso(fallbackToday),
    [fallbackToday]
  );

  const sourceDraft = useMemo<RangeDraft>(
    () => ({
      startDate: normalizeIsoDate(initialStartDate) ?? fallbackMonthStart,
      endDate: normalizeIsoDate(initialEndDate) ?? fallbackToday,
    }),
    [initialStartDate, initialEndDate, fallbackMonthStart, fallbackToday]
  );

  const draft = useScopedDraft({
    source: sourceDraft,
    ready: visible && status !== 'no-permission',
    identity,
  });

  useEffect(() => {
    epochRef.current += 1;
    setConfirmDiscardOpen(false);
    setStartError(null);
    setEndError(null);
    setFormError(null);
  }, [scopeKey, contextKey, visible]);

  useEffect(
    () => () => {
      epochRef.current += 1;
    },
    []
  );

  const applyLock = useSubmitLock({
    onError: (err) => {
      if (pendingEpochRef.current !== epochRef.current) return;
      setFormError(
        resolveErrorMessage(err, describeError, m.commonSomethingWentWrong)
      );
    },
  });

  const handleRequestClose = useCallback(() => {
    if (applyLock.isLocked) return;
    if (status !== 'no-permission' && draft.isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  }, [applyLock.isLocked, status, draft.isDirty, onClose]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleRequestClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, handleRequestClose]);

  const handlePickStart = async () => {
    if (!onPickStartDate || applyLock.isLocked) return;
    const epoch = epochRef.current;
    const picked = await onPickStartDate(draft.values.startDate, {
      minDate: minDateIso,
      maxDate: maxDateIso,
    });
    if (epoch !== epochRef.current || typeof picked !== 'string') return;
    const normalized = normalizeIsoDate(picked);
    setFormError(null);
    if (!normalized) {
      setStartError(m.financeInterestDateInvalid);
      return;
    }
    if (!isWithinBounds(normalized, minDateIso, maxDateIso)) {
      setStartError(m.financeDateOutOfRange);
      return;
    }
    setStartError(null);
    draft.updateField('startDate', normalized);
    // Match Flutter: if end is before the newly chosen start, shift end to start.
    const currentEnd = parseDateKey(draft.values.endDate);
    const nextStart = parseDateKey(normalized);
    if (
      currentEnd &&
      nextStart &&
      compareCalendarDates(currentEnd, nextStart) < 0
    ) {
      draft.updateField('endDate', normalized);
      setEndError(null);
    }
  };

  const handlePickEnd = async () => {
    if (!onPickEndDate || applyLock.isLocked) return;
    const epoch = epochRef.current;
    const picked = await onPickEndDate(draft.values.endDate, {
      minDate: draft.values.startDate,
      maxDate: maxDateIso,
    });
    if (epoch !== epochRef.current || typeof picked !== 'string') return;
    const normalized = normalizeIsoDate(picked);
    setFormError(null);
    if (!normalized) {
      setEndError(m.financeInterestDateInvalid);
      return;
    }
    if (!isWithinBounds(normalized, minDateIso, maxDateIso)) {
      setEndError(m.financeDateOutOfRange);
      return;
    }
    const startParsed = parseDateKey(draft.values.startDate);
    const endParsed = parseDateKey(normalized);
    if (
      startParsed &&
      endParsed &&
      compareCalendarDates(endParsed, startParsed) < 0
    ) {
      setEndError(m.financeBudgetEndAfterStart);
      return;
    }
    setEndError(null);
    draft.updateField('endDate', normalized);
  };

  const handleApply = () => {
    if (status !== 'ready') return;
    const startIso = normalizeIsoDate(draft.values.startDate);
    const endIso = normalizeIsoDate(draft.values.endDate);
    let nextStartError: string | null = null;
    let nextEndError: string | null = null;

    if (!startIso) {
      nextStartError = m.financeInterestDateInvalid;
    } else if (!isWithinBounds(startIso, minDateIso, maxDateIso)) {
      nextStartError = m.financeDateOutOfRange;
    }

    if (!endIso) {
      nextEndError = m.financeInterestDateInvalid;
    } else if (!isWithinBounds(endIso, minDateIso, maxDateIso)) {
      nextEndError = m.financeDateOutOfRange;
    } else if (startIso) {
      const startParsed = parseDateKey(startIso);
      const endParsed = parseDateKey(endIso);
      if (
        startParsed &&
        endParsed &&
        compareCalendarDates(endParsed, startParsed) < 0
      ) {
        nextEndError = m.financeBudgetEndAfterStart;
      }
    }

    setStartError(nextStartError);
    setEndError(nextEndError);
    setFormError(null);
    if (nextStartError || nextEndError || !startIso || !endIso) return;

    const epoch = epochRef.current;
    pendingEpochRef.current = epoch;
    applyLock.run(async () => {
      await onApply({ startDate: startIso, endDate: endIso });
      if (epoch !== epochRef.current) return;
      draft.reset({ startDate: startIso, endDate: endIso });
      onClose();
    });
  };

  const startDisplay = formatDateLabel
    ? formatDateLabel(draft.values.startDate)
    : draft.values.startDate;
  const endDisplay = formatDateLabel
    ? formatDateLabel(draft.values.endDate)
    : draft.values.endDate;

  const showApply = status === 'ready';

  return (
    <>
      <Sheet
        visible={visible}
        onClose={handleRequestClose}
        dismissDisabled={applyLock.isLocked}
        title={m.financeCustomDateRange}
        closeLabel={m.commonClose}
        testID="custom-date-range-sheet"
        footer={
          showApply ? (
            <Button
              testID="custom-date-range-apply"
              label={m.commonApply}
              variant="primary"
              loading={applyLock.isLocked}
              disabled={applyLock.isLocked}
              onPress={handleApply}
              fullWidth
            />
          ) : undefined
        }
      >
        <ScreenStateGate
          status={status}
          offline={offline}
          hasSavedContent={status === 'ready'}
          onRetry={onRetry}
          labels={{
            loading: m.commonLoading,
            emptyTitle: m.financeCustomDateRange,
            errorTitle: m.commonSomethingWentWrong,
            errorDescription,
            retryLabel: m.commonRetry,
            offlineTitle: m.screenOfflineTitle,
            offlineDescription: m.screenOfflineDescription,
            noPermissionTitle: m.screenNoPermissionTitle,
            noPermissionDescription: m.screenNoPermissionDescription,
          }}
        >
          <View style={{ gap: theme.space['3'] }}>
            {formError ? (
              <Banner
                testID="custom-date-range-error"
                title={formError}
                tone="error"
              />
            ) : null}

            <DateField
              testID="custom-date-range-start"
              label={m.financeStartDate}
              placeholder={m.placeholderSelectDate}
              value={startDisplay}
              errorText={startError ?? undefined}
              disabled={applyLock.isLocked || !onPickStartDate}
              onPress={() => {
                void handlePickStart();
              }}
            />

            <DateField
              testID="custom-date-range-end"
              label={m.financeEndDate}
              placeholder={m.placeholderSelectDate}
              value={endDisplay}
              errorText={endError ?? undefined}
              disabled={applyLock.isLocked || !onPickEndDate}
              onPress={() => {
                void handlePickEnd();
              }}
            />
          </View>
        </ScreenStateGate>
      </Sheet>

      <Dialog
        visible={confirmDiscardOpen && status !== 'no-permission'}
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
        testID="custom-date-range-discard-dialog"
      />
    </>
  );
}
