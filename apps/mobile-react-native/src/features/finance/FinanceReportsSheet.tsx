import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  getFinancePeriod,
  shiftFinancePeriod,
} from '../../logic/finance/periods';
import type {
  ExchangeRate,
  FinancePeriod,
  FinanceTransaction,
} from '../../logic/finance/types';
import {
  Banner,
  EmptyState,
  ErrorState,
  IconButton,
  Select,
  Sheet,
  SkeletonRows,
  Tabs,
  Text,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import {
  FinanceReportCategoryCard,
  FinanceReportFlowCard,
  FinanceReportMovementCard,
} from './FinanceReportCharts';
import {
  buildFinanceWalletReport,
  canAdvanceReportPeriod,
  formatReportPeriodLabel,
  formatReportStartDate,
  switchReportPeriodKind,
} from './financeReportLogic';
import {
  ALL_WALLETS_REPORT_VALUE,
  type FinanceReportLoadParams,
  type FinanceReportPeriodKind,
  type FinanceReportWallet,
} from './reportTypes';

export interface FinanceReportsSheetProps {
  /** Required account and workspace scope key; changing it resets selection, closes the sheet, and ignores late responses. */
  scopeKey: string;
  visible: boolean;
  onClose: () => void;
  wallets: readonly FinanceReportWallet[];
  workspaceCurrency: string;
  exchangeRates?: readonly ExchangeRate[];
  /** Workspace permission `view_finance_stats`. */
  canViewStats: boolean;
  /** Matches device amount-visibility preference; defaults to hidden (`false`). */
  showAmounts?: boolean;
  offline?: boolean;
  locale?: Locale;
  /** Required IANA time zone supplied by the host (no default). */
  timeZone: string;
  now?: Date;
  /** Async loader matching Flutter `getReportTransactions`. */
  onLoadTransactions?: (
    params: FinanceReportLoadParams
  ) => Promise<readonly FinanceTransaction[]>;
  /** Optional controlled transactions list when parent manages loading. */
  transactions?: readonly FinanceTransaction[];
  /** Optional controlled status override when parent manages loading/errors. */
  status?: ScreenStatus;
  /** Optional controlled error kind when parent supplies `status="error"`. */
  errorKind?: 'missing-rates' | 'unavailable';
  onRetry?: () => void;
}

interface PeriodState {
  readonly period: FinancePeriod;
  readonly timeZone: string;
  readonly userNavigated: boolean;
}

interface ScopedLoadedRows {
  readonly key: string;
  readonly rows: readonly FinanceTransaction[];
}

export function FinanceReportsSheet(props: FinanceReportsSheetProps) {
  const { scopeKey, visible, onClose, locale = 'en' } = props;
  const m = getMessages(locale);

  const prevScopeRef = useRef(scopeKey);
  const isScopeTransition = prevScopeRef.current !== scopeKey;

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    if (visible) {
      onClose();
    }
  }, [onClose, scopeKey, visible]);

  return (
    <Sheet
      testID="finance-reports-sheet"
      visible={visible}
      onClose={onClose}
      title={m.financeReports}
      closeLabel={m.commonClose}
    >
      <FinanceReportsSheetContent
        key={scopeKey}
        {...props}
        active={visible && !isScopeTransition}
      />
    </Sheet>
  );
}

interface FinanceReportsSheetContentProps extends FinanceReportsSheetProps {
  active: boolean;
}

function FinanceReportsSheetContent({
  scopeKey,
  active,
  wallets,
  workspaceCurrency,
  exchangeRates = [],
  canViewStats,
  showAmounts = false,
  offline = false,
  locale = 'en',
  timeZone,
  now,
  onLoadTransactions,
  transactions: controlledTransactions,
  status: controlledStatus,
  errorKind: controlledErrorKind,
  onRetry,
}: FinanceReportsSheetContentProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const anchorNow = useMemo(() => now ?? new Date(), [now]);
  const initialWalletId = wallets[0]?.id ?? '';

  const [selectedWalletId, setSelectedWalletId] =
    useState<string>(initialWalletId);
  const [periodState, setPeriodState] = useState<PeriodState>(() => ({
    period: getFinancePeriod('month', anchorNow, timeZone),
    timeZone,
    userNavigated: false,
  }));
  const [loadedTransactions, setLoadedTransactions] =
    useState<ScopedLoadedRows | null>(null);
  const [loading, setLoading] = useState(false);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const generationRef = useRef(0);
  const onLoadRef = useRef(onLoadTransactions);
  onLoadRef.current = onLoadTransactions;

  const period = useMemo(() => {
    if (periodState.timeZone === timeZone) return periodState.period;
    return periodState.userNavigated
      ? shiftFinancePeriod(periodState.period, 0, timeZone)
      : getFinancePeriod(periodState.period.kind, anchorNow, timeZone);
  }, [anchorNow, periodState, timeZone]);

  const reportWallets = useMemo(
    () => wallets.filter((wallet) => wallet.reportOptIn !== false),
    [wallets]
  );

  // Cancel any in-flight load on unmount (e.g. scopeKey change) so late responses are ignored.
  useEffect(() => {
    return () => {
      generationRef.current += 1;
    };
  }, []);

  // Cancel any in-flight load when sheet closes or transitions scope.
  useEffect(() => {
    if (!active) {
      generationRef.current += 1;
      setLoading(false);
    }
  }, [active]);

  // Keep selectedWalletId valid if wallets list updates while open.
  useEffect(() => {
    if (wallets.length === 0) {
      setSelectedWalletId('');
      return;
    }
    const canSelectAll = reportWallets.length > 1;
    if (selectedWalletId === ALL_WALLETS_REPORT_VALUE && canSelectAll) {
      return;
    }
    if (!wallets.some((w) => w.id === selectedWalletId)) {
      setSelectedWalletId(wallets[0]!.id);
    }
  }, [reportWallets.length, selectedWalletId, wallets]);

  const effectiveNoPermission =
    !canViewStats || controlledStatus === 'no-permission';

  const selectedWallet = useMemo(
    () =>
      selectedWalletId === ALL_WALLETS_REPORT_VALUE
        ? null
        : (wallets.find((w) => w.id === selectedWalletId) ?? null),
    [selectedWalletId, wallets]
  );

  const walletScope = useMemo(
    () =>
      selectedWallet === null
        ? `all:${reportWallets.map((w) => w.id).join(',')}`
        : selectedWallet.id,
    [reportWallets, selectedWallet]
  );

  const loadKey = `${scopeKey}:${walletScope}:${period.kind}:${period.startMs}:${period.endMs}`;

  useEffect(() => {
    const loader = onLoadRef.current;
    if (!active || effectiveNoPermission || wallets.length === 0 || !loader) {
      return;
    }
    if (offline) {
      setLoading(false);
      return;
    }

    const generation = ++generationRef.current;
    const requestKey = loadKey;
    setLoading(true);
    setFailedKey((current) => (current === requestKey ? null : current));

    const walletIds =
      selectedWallet === null ? reportWallets.map((w) => w.id) : [];

    Promise.resolve(
      loader({
        walletId: selectedWallet?.id ?? null,
        walletIds,
        period,
      })
    ).then(
      (rows) => {
        if (generationRef.current !== generation) return;
        setLoadedTransactions({ key: requestKey, rows });
        setLoading(false);
      },
      () => {
        if (generationRef.current !== generation) return;
        setLoadedTransactions((current) =>
          current?.key === requestKey ? null : current
        );
        setFailedKey(requestKey);
        setLoading(false);
      }
    );
  }, [
    active,
    effectiveNoPermission,
    loadKey,
    offline,
    period,
    reloadNonce,
    reportWallets,
    selectedWallet,
    wallets.length,
  ]);

  const handleRetry = useCallback(() => {
    if (onLoadRef.current) {
      setReloadNonce((n) => n + 1);
    }
    onRetry?.();
  }, [onRetry]);

  const walletOptions = useMemo<readonly SelectOption<string>[]>(() => {
    const items: SelectOption<string>[] = [];
    if (reportWallets.length > 1) {
      items.push({
        value: ALL_WALLETS_REPORT_VALUE,
        label: m.financeAllWallets,
      });
    }
    for (const wallet of wallets) {
      items.push({
        value: wallet.id,
        label: wallet.name,
      });
    }
    return items;
  }, [m.financeAllWallets, reportWallets.length, wallets]);

  const periodTabs = useMemo(
    () => [
      { key: 'week' as const, label: m.financePeriodWeek },
      { key: 'month' as const, label: m.financeMonth },
      { key: 'year' as const, label: m.financePeriodYear },
    ],
    [m.financeMonth, m.financePeriodWeek, m.financePeriodYear]
  );

  const activeTransactions = onLoadTransactions
    ? loadedTransactions?.key === loadKey
      ? loadedTransactions.rows
      : null
    : (controlledTransactions ?? null);
  const loadFailed = failedKey === loadKey;

  const computedResult = useMemo(() => {
    if (
      effectiveNoPermission ||
      wallets.length === 0 ||
      activeTransactions === null
    ) {
      return null;
    }
    return buildFinanceWalletReport(
      {
        period,
        transactions: activeTransactions,
        selectedWallet,
        reportWallets,
        workspaceCurrency,
        exchangeRates,
        timeZone,
      },
      locale
    );
  }, [
    activeTransactions,
    effectiveNoPermission,
    exchangeRates,
    locale,
    period,
    reportWallets,
    selectedWallet,
    timeZone,
    wallets.length,
    workspaceCurrency,
  ]);

  const periodLabel = useMemo(
    () => formatReportPeriodLabel(period, locale),
    [locale, period]
  );
  const startDateLabel = useMemo(
    () => formatReportStartDate(period, locale),
    [locale, period]
  );
  const nextAllowed = useMemo(
    () => canAdvanceReportPeriod(period, anchorNow, timeZone),
    [anchorNow, period, timeZone]
  );

  const renderBody = () => {
    if (effectiveNoPermission) {
      return (
        <EmptyState
          testID="finance-reports-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.financeNoAccessTitle}
          description={m.financeNoAccessBody}
        />
      );
    }

    if (wallets.length === 0) {
      return (
        <EmptyState
          testID="finance-reports-no-wallets"
          icon="wallet-outline"
          tone="blue"
          title={m.financeReportsNeedWallet}
        />
      );
    }

    const isLoading =
      controlledStatus === 'loading' ||
      (Boolean(onLoadTransactions) && loading);
    const hasSavedReport = computedResult !== null;

    const renderReportContent = () => {
      if (offline && !hasSavedReport) {
        return (
          <EmptyState
            testID="finance-reports-offline"
            icon="cloud-offline-outline"
            tone="orange"
            title={m.financeOfflineTitle}
            description={m.financeOfflineBody}
            actionLabel={
              onLoadTransactions || onRetry ? m.commonRetry : undefined
            }
            onAction={onLoadTransactions || onRetry ? handleRetry : undefined}
          />
        );
      }

      if (isLoading) {
        return <SkeletonRows count={4} loadingLabel={m.commonLoading} />;
      }

      if (controlledStatus === 'error' || loadFailed) {
        const title =
          controlledErrorKind === 'missing-rates'
            ? m.financeReportRatesMissing
            : m.financeReportUnavailable;
        return (
          <ErrorState
            testID="finance-reports-error"
            title={title}
            retryLabel={m.commonRetry}
            onRetry={handleRetry}
          />
        );
      }

      if (computedResult?.kind === 'missing-rates') {
        const description =
          computedResult.missingCurrencies.length > 0
            ? formatMessage(
                m.financeReportMissingRateCurrencies,
                { currencies: computedResult.missingCurrencies.join(', ') },
                locale
              )
            : undefined;
        return (
          <ErrorState
            testID="finance-reports-missing-rates"
            title={m.financeReportRatesMissing}
            description={description}
            retryLabel={m.commonRetry}
            onRetry={handleRetry}
          />
        );
      }

      if (
        controlledStatus === 'empty' ||
        !computedResult ||
        !computedResult.report.hasRows
      ) {
        return (
          <EmptyState
            testID="finance-reports-empty"
            icon="bar-chart-outline"
            tone="blue"
            title={formatMessage(
              m.financeNoTransactionsInPeriod,
              { period: periodLabel },
              locale
            )}
          />
        );
      }

      const { report } = computedResult;

      return (
        <View style={{ gap: theme.space['3'] }}>
          {offline ? (
            <Banner
              testID="finance-reports-offline-banner"
              tone="offline"
              title={m.financeOfflineTitle}
              description={m.financeOfflineBody}
              actionLabel={
                onLoadTransactions || onRetry ? m.commonRetry : undefined
              }
              onAction={onLoadTransactions || onRetry ? handleRetry : undefined}
            />
          ) : null}

          {report.converted ? (
            <Banner
              testID="finance-reports-converted-banner"
              tone="info"
              title={m.financeReportConverted}
            />
          ) : null}

          {report.excludedOtherCurrencyCount > 0 ? (
            <Banner
              testID="finance-reports-excluded-currency-banner"
              tone="warning"
              title={formatMessage(
                m.financeReportExcludedOtherCurrency,
                {
                  count: report.excludedOtherCurrencyCount,
                  currencies: report.excludedOtherCurrencyCurrencies.join(', '),
                },
                locale
              )}
            />
          ) : null}

          <FinanceReportFlowCard
            report={report}
            showAmounts={showAmounts}
            locale={locale}
          />

          <FinanceReportMovementCard
            movement={report.movement}
            startDateLabel={startDateLabel}
            currency={report.currency}
            converted={report.converted}
            showAmounts={showAmounts}
            locale={locale}
          />

          <FinanceReportCategoryCard
            testID="finance-report-income-categories"
            kindLabel={m.financeIncome}
            categories={report.incomeCategories}
            converted={report.converted}
            showAmounts={showAmounts}
            locale={locale}
          />

          <FinanceReportCategoryCard
            testID="finance-report-expense-categories"
            kindLabel={m.financeExpense}
            categories={report.expenseCategories}
            converted={report.converted}
            showAmounts={showAmounts}
            locale={locale}
          />
        </View>
      );
    };

    return (
      <View style={{ gap: theme.space['3'] }}>
        <Select<string>
          testID="finance-reports-wallet-select"
          label={m.financeWallet}
          placeholder={m.financeSelectWallet}
          closeLabel={m.commonClose}
          value={selectedWalletId}
          options={walletOptions}
          onChange={(next) => {
            setSelectedWalletId(next);
          }}
        />

        <Tabs<FinanceReportPeriodKind>
          testID="finance-reports-period-tabs"
          value={period.kind as FinanceReportPeriodKind}
          onChange={(nextKind) => {
            setPeriodState({
              period: switchReportPeriodKind(
                period,
                nextKind,
                anchorNow,
                timeZone
              ),
              timeZone,
              userNavigated: true,
            });
          }}
          items={periodTabs}
        />

        <View style={[styles.periodNav, { gap: theme.space['2'] }]}>
          <IconButton
            testID="finance-reports-prev"
            icon="chevron-back"
            variant="surface"
            accessibilityLabel={m.financePreviousPeriod}
            onPress={() =>
              setPeriodState({
                period: shiftFinancePeriod(period, -1, timeZone),
                timeZone,
                userNavigated: true,
              })
            }
          />
          <Text
            testID="finance-reports-period-label"
            variant="ui"
            align="center"
            style={styles.flex}
          >
            {periodLabel}
          </Text>
          <IconButton
            testID="finance-reports-next"
            icon="chevron-forward"
            variant="surface"
            accessibilityLabel={m.financeNextPeriod}
            disabled={!nextAllowed}
            onPress={() => {
              if (!nextAllowed) return;
              setPeriodState({
                period: shiftFinancePeriod(period, 1, timeZone),
                timeZone,
                userNavigated: true,
              });
            }}
          />
        </View>

        {renderReportContent()}
      </View>
    );
  };

  return renderBody();
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  periodNav: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
