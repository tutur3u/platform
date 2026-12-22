'use client';

import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Loader2,
  Plus,
  TrendingDown,
  TrendingUp,
} from '@tuturuuu/icons';
import { deleteTransaction } from '@tuturuuu/internal-api/finance';
import type { Transaction } from '@tuturuuu/types/primitives/Transaction';
import type {
  TransactionPeriod,
  TransactionPeriodResponse,
  TransactionViewMode,
} from '@tuturuuu/types/primitives/TransactionPeriod';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { convertCurrency } from '@tuturuuu/utils/exchange-rates';
import { cn, getCurrencyLocale } from '@tuturuuu/utils/format';
import { resolveAutoTimezone } from '@tuturuuu/utils/timezone';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import timezone from 'dayjs/plugin/timezone';
import utc from 'dayjs/plugin/utc';
import moment from 'moment';
import 'moment/locale/vi';

// Initialize dayjs plugins for timezone-aware date operations
dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(isoWeek);

import ModifiableDialogTrigger from '@tuturuuu/ui/custom/modifiable-dialog-trigger';
import {
  type FinancePermissionRequestUser,
  FinancePermissionWarningDialog,
} from '@tuturuuu/ui/finance/shared/finance-permission-warning-dialog';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { parseAsArrayOf, parseAsString, useQueryState } from 'nuqs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useExchangeRates } from '../../../../hooks/use-exchange-rates';
import {
  FINANCE_HIDDEN_AMOUNT,
  FINANCE_HIDDEN_COMPACT_AMOUNT,
  useFinanceConfidentialVisibility,
} from '../shared/use-finance-confidential-visibility';
import { TransactionForm } from './form';
import {
  getTransactionStatsWithInternalApi,
  listInfiniteTransactionsWithInternalApi,
  listTransactionPeriodsWithInternalApi,
} from './internal-api';
import { PeriodBreakdownPanel } from './period-charts';
import { invalidateTransactionMutationQueries } from './query-invalidation';
import { TransactionCard } from './transaction-card';
import { TransactionStatistics } from './transaction-statistics';
import { mergeLinkedTransferTransactions } from './transfer-merge';
import { useTransactionDeleteErrorToast } from './use-transaction-delete-error-toast';

interface InfiniteTransactionsListProps {
  wsId: string;
  walletId?: string;
  initialData?: Transaction[];
  currency?: string;
  /** IANA timezone identifier for period grouping (e.g., 'America/New_York'). Defaults to browser timezone. */
  timezone?: string | null;
  /** View mode for transaction grouping */
  viewMode?: TransactionViewMode;
  canCreateTransactions?: boolean;
  canChangeFinanceWallets?: boolean;
  canSetFinanceWalletsOnCreate?: boolean;
  canCreateConfidentialTransactions?: boolean;
  canUpdateTransactions?: boolean;
  canDeleteTransactions?: boolean;
  canUpdateConfidentialTransactions?: boolean;
  canDeleteConfidentialTransactions?: boolean;
  canViewConfidentialAmount?: boolean;
  canViewConfidentialDescription?: boolean;
  canViewConfidentialCategory?: boolean;
  /** Hide transaction creator (useful for personal workspaces) */
  isPersonalWorkspace?: boolean;
  permissionRequestUser?: FinancePermissionRequestUser | null;
}

interface TransactionResponse {
  data: Transaction[];
  nextCursor: string | null;
  hasMore: boolean;
}

interface GroupedTransactions {
  date: string;
  label: string;
  transactions: Transaction[];
  isExpanded?: boolean;
  /** Pre-computed period statistics from server (for period-based views) */
  periodStats?: {
    totalIncome: number;
    totalExpense: number;
    netTotal: number;
    transactionCount: number;
    hasRedactedAmounts?: boolean;
  };
}

export function InfiniteTransactionsList({
  wsId,
  walletId,
  currency,
  timezone: timezoneProp,
  viewMode = 'daily',
  canCreateTransactions,
  canChangeFinanceWallets,
  canSetFinanceWalletsOnCreate,
  canCreateConfidentialTransactions,
  canUpdateTransactions,
  canDeleteTransactions,
  canUpdateConfidentialTransactions,
  canDeleteConfidentialTransactions: _canDeleteConfidentialTransactions,
  canViewConfidentialAmount: _canViewConfidentialAmount,
  canViewConfidentialDescription: _canViewConfidentialDescription,
  canViewConfidentialCategory: _canViewConfidentialCategory,
  isPersonalWorkspace,
  permissionRequestUser,
}: InfiniteTransactionsListProps) {
  const t = useTranslations();
  const showDeleteError = useTransactionDeleteErrorToast(wsId);
  const locale = useLocale();
  const queryClient = useQueryClient();
  const router = useRouter();
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const { data: exchangeRatesData } = useExchangeRates();
  const exchangeRates = exchangeRatesData?.data ?? [];
  const { isConfidential: areNumbersHidden } =
    useFinanceConfidentialVisibility();
  const [selectedTransaction, setSelectedTransaction] =
    useState<Transaction | null>(null);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [transactionToDelete, setTransactionToDelete] =
    useState<Transaction | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [createForGroupDate, setCreateForGroupDate] = useState<string | null>(
    null
  );

  // Resolve timezone: if 'auto' or null/undefined, use browser timezone
  const resolvedTimezone = useMemo(
    () => resolveAutoTimezone(timezoneProp),
    [timezoneProp]
  );

  // Set moment locale
  useEffect(() => {
    moment.locale(locale);
  }, [locale]);

  const handleTransactionClick = (transaction: Transaction) => {
    setSelectedTransaction(transaction);
    setIsEditDialogOpen(true);
  };

  const handleCloseDialog = () => {
    setIsEditDialogOpen(false);
    setSelectedTransaction(null);
  };

  const handleTransactionUpdate = () => {
    void invalidateTransactionMutationQueries(queryClient, wsId);

    if (walletId) {
      router.refresh();
    }
  };

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteTransaction(wsId, id),
    onSuccess: () => {
      toast.success(t('ws-transactions.transaction_deleted'));
      handleTransactionUpdate();
      setTransactionToDelete(null);
    },
    onError: (error) => {
      const fallback = t('ws-transactions.failed_to_delete_transaction');
      showDeleteError(error, fallback);
    },
  });

  const handleDeleteClick = (transaction: Transaction) => {
    setTransactionToDelete(transaction);
  };

  const handleConfirmDelete = () => {
    if (transactionToDelete?.id) {
      deleteMutation.mutate(transactionToDelete.id);
    }
  };

  const toggleGroup = (dateKey: string) => {
    setExpandedGroups((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(dateKey)) {
        newSet.delete(dateKey);
      } else {
        newSet.add(dateKey);
      }
      return newSet;
    });
  };

  const [q] = useQueryState(
    'q',
    parseAsString.withDefault('').withOptions({
      shallow: true,
    })
  );

  const [userIds] = useQueryState(
    'userIds',
    parseAsArrayOf(parseAsString).withDefault([]).withOptions({
      shallow: true,
    })
  );

  const [categoryIds] = useQueryState(
    'categoryIds',
    parseAsArrayOf(parseAsString).withDefault([]).withOptions({
      shallow: true,
    })
  );

  const [walletIds] = useQueryState(
    'walletIds',
    parseAsArrayOf(parseAsString).withDefault([]).withOptions({
      shallow: true,
    })
  );

  const [tagIds] = useQueryState(
    'tagIds',
    parseAsArrayOf(parseAsString).withDefault([]).withOptions({
      shallow: true,
    })
  );

  const [transactionType] = useQueryState(
    'transactionType',
    parseAsString.withOptions({
      shallow: true,
    })
  );

  const [start] = useQueryState(
    'start',
    parseAsString.withOptions({
      shallow: true,
    })
  );

  const [end] = useQueryState(
    'end',
    parseAsString.withOptions({
      shallow: true,
    })
  );

  const buildQueryInput = useCallback(
    (cursor?: string, isPeriods = false) => {
      return {
        categoryIds,
        cursor,
        end,
        limit: isPeriods ? 10 : 20,
        q,
        start,
        tagIds,
        transactionType,
        userIds,
        walletId,
        walletIds,
      };
    },
    [
      q,
      walletId,
      transactionType,
      start,
      end,
      userIds,
      categoryIds,
      walletIds,
      tagIds,
    ]
  );

  // Generate period label based on view mode with timezone awareness
  const generatePeriodLabel = useCallback(
    (periodStart: string, mode: TransactionViewMode): string => {
      // Parse the period start in the resolved timezone for accurate comparisons
      // The server already returns period boundaries in the requested timezone
      const date = dayjs(periodStart).tz(resolvedTimezone);
      const now = dayjs().tz(resolvedTimezone);

      // Use moment for formatting (better locale support) but dayjs for comparison
      const momentDate = moment(date.toDate());
      momentDate.locale(locale);

      switch (mode) {
        case 'daily': {
          // Compare dates in the user's timezone
          const todayStart = now.startOf('day');
          const dateStart = date.startOf('day');
          const daysDiff = todayStart.diff(dateStart, 'day');

          if (daysDiff === 0) return t('date_groups.today');
          if (daysDiff === 1) return t('date_groups.yesterday');
          return momentDate.format('dddd, DD MMMM YYYY');
        }
        case 'weekly': {
          const weekNum = date.isoWeek();
          const year = date.isoWeekYear();
          const weekStart = date.startOf('isoWeek');
          const weekEnd = date.endOf('isoWeek');
          const rangeStr = `${weekStart.format('MMM D')} - ${weekEnd.format('MMM D, YYYY')}`;
          return `${t('finance-transactions.week-label', { number: weekNum, year })} (${rangeStr})`;
        }
        case 'monthly':
          return momentDate.format('MMMM YYYY');
        case 'yearly':
          return momentDate.format('YYYY');
        default:
          return momentDate.format('dddd, DD MMMM YYYY');
      }
    },
    [t, resolvedTimezone, locale]
  );

  // Use periods endpoint for non-daily view modes
  const usePeriods = viewMode !== 'daily';

  // Query for daily view (individual transactions)
  const {
    data: dailyData,
    fetchNextPage: fetchNextDailyPage,
    hasNextPage: hasNextDailyPage,
    isFetchingNextPage: isFetchingNextDailyPage,
    isLoading: isLoadingDaily,
    error: dailyError,
  } = useInfiniteQuery<TransactionResponse>({
    queryKey: [
      `/api/workspaces/${wsId}/transactions/infinite`,
      q,
      userIds,
      categoryIds,
      walletIds,
      tagIds,
      transactionType,
      walletId,
      start,
      end,
      'daily',
    ],
    queryFn: async ({ pageParam }) => {
      const json = await listInfiniteTransactionsWithInternalApi(
        wsId,
        buildQueryInput(pageParam as string | undefined)
      );

      return {
        ...json,
        data: json.data.map((tx) => ({
          ...tx,
          is_amount_confidential: tx.is_amount_confidential ?? undefined,
          is_category_confidential: tx.is_category_confidential ?? undefined,
          is_description_confidential:
            tx.is_description_confidential ?? undefined,
        })),
      } satisfies TransactionResponse;
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    initialPageParam: undefined,
    enabled: !usePeriods,
  });

  // Query for period-based views (weekly, monthly, yearly)
  const {
    data: periodsData,
    fetchNextPage: fetchNextPeriodsPage,
    hasNextPage: hasNextPeriodsPage,
    isFetchingNextPage: isFetchingNextPeriodsPage,
    isLoading: isLoadingPeriods,
    error: periodsError,
  } = useInfiniteQuery<TransactionPeriodResponse>({
    queryKey: [
      `/api/workspaces/${wsId}/transactions/periods`,
      q,
      userIds,
      categoryIds,
      walletIds,
      tagIds,
      transactionType,
      walletId,
      start,
      end,
      viewMode,
      resolvedTimezone,
    ],
    queryFn: async ({ pageParam }) =>
      listTransactionPeriodsWithInternalApi(wsId, {
        ...buildQueryInput(pageParam as string | undefined, true),
        timezone: resolvedTimezone,
        viewMode,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    initialPageParam: undefined,
    enabled: usePeriods,
  });

  // Unified state based on view mode
  const fetchNextPage = usePeriods ? fetchNextPeriodsPage : fetchNextDailyPage;
  const hasNextPage = usePeriods ? hasNextPeriodsPage : hasNextDailyPage;
  const isFetchingNextPage = usePeriods
    ? isFetchingNextPeriodsPage
    : isFetchingNextDailyPage;
  const isLoading = usePeriods ? isLoadingPeriods : isLoadingDaily;
  const error = usePeriods ? periodsError : dailyError;

  // All transactions for daily view
  const allTransactions = usePeriods
    ? []
    : dailyData?.pages.flatMap((page) => page.data) || [];
  const visibleTransactions = useMemo(
    () => mergeLinkedTransferTransactions(allTransactions),
    [allTransactions]
  );

  // All periods for period-based views
  const allPeriods: TransactionPeriod[] = usePeriods
    ? periodsData?.pages.flatMap((page) => page.data) || []
    : [];

  // Check if any filter is active
  const hasActiveFilter =
    !!q ||
    userIds.length > 0 ||
    categoryIds.length > 0 ||
    walletIds.length > 0 ||
    tagIds.length > 0 ||
    !!transactionType ||
    !!start ||
    !!end ||
    !!walletId;

  const { data: stats, isLoading: isStatsLoading } = useQuery({
    queryKey: [
      `/api/workspaces/${wsId}/transactions/stats`,
      q,
      userIds,
      categoryIds,
      walletIds,
      tagIds,
      transactionType,
      walletId,
      start,
      end,
    ],
    queryFn: () => getTransactionStatsWithInternalApi(wsId, buildQueryInput()),
    enabled: hasActiveFilter && !isLoading && !error,
  });

  // Group transactions by date (for daily view) or use periods (for other views)
  const groupedTransactions = useMemo(() => {
    // For period-based views, convert periods to grouped transactions format
    if (usePeriods) {
      return allPeriods.map((period) => {
        const transactions = mergeLinkedTransferTransactions(
          period.transactions || []
        );

        return {
          date: period.periodStart,
          label: generatePeriodLabel(period.periodStart, viewMode),
          transactions,
          // Store period stats for display
          periodStats: {
            totalIncome: period.totalIncome,
            totalExpense: period.totalExpense,
            netTotal: period.netTotal,
            transactionCount: transactions.length,
            hasRedactedAmounts: period.hasRedactedAmounts,
          },
        };
      });
    }

    // For daily view, group transactions by date in the user's timezone
    const groups: GroupedTransactions[] = [];
    const now = dayjs().tz(resolvedTimezone);

    visibleTransactions.forEach((transaction) => {
      // Parse transaction date in the user's timezone
      const transactionDate = dayjs(transaction.taken_at).tz(resolvedTimezone);
      const dateKey = transactionDate.format('YYYY-MM-DD');

      // Use moment for label formatting (better locale support)
      const momentDate = moment(transactionDate.toDate());
      momentDate.locale(locale);

      let label: string;
      const todayStart = now.startOf('day');
      const txDateStart = transactionDate.startOf('day');
      const daysDiff = todayStart.diff(txDateStart, 'day');

      if (daysDiff === 0) {
        label = t('date_groups.today');
      } else if (daysDiff === 1) {
        label = t('date_groups.yesterday');
      } else if (daysDiff < 7) {
        label = momentDate.format('dddd, DD MMMM YYYY');
      } else if (transactionDate.isSame(now, 'month')) {
        label = momentDate.format('dddd, DD MMMM YYYY');
      } else if (transactionDate.isSame(now, 'year')) {
        label = momentDate.format('MMMM YYYY');
      } else {
        label = momentDate.format('dddd, DD MMMM YYYY');
      }

      let group = groups.find((g) => g.date === dateKey);
      if (!group) {
        group = { date: dateKey, label, transactions: [] };
        groups.push(group);
      }

      group.transactions.push(transaction);
    });

    return groups;
  }, [
    visibleTransactions,
    allPeriods,
    usePeriods,
    viewMode,
    t,
    generatePeriodLabel,
    resolvedTimezone,
    locale,
  ]);

  // Intersection Observer for auto-loading
  useEffect(() => {
    if (!loadMoreRef.current || !hasNextPage || isFetchingNextPage) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          fetchNextPage();
        }
      },
      { threshold: 0.1 }
    );

    observer.observe(loadMoreRef.current);

    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  if (isLoading) {
    return (
      <LoadingRegion srLabel={t('common.loading')} className="space-y-3 py-2">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton
            key={index}
            aria-hidden="true"
            className="h-20 w-full rounded-2xl"
          />
        ))}
      </LoadingRegion>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-dynamic-red/30 bg-linear-to-br from-dynamic-red/10 to-dynamic-red/5 p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-dynamic-red/20">
          <TrendingDown className="h-8 w-8 text-dynamic-red" />
        </div>
        <h3 className="mb-2 font-semibold text-dynamic-red text-lg">
          {t('common.error')}
        </h3>
        <p className="text-muted-foreground text-sm">
          {error instanceof Error ? error.message : t('common.unknown')}
        </p>
      </div>
    );
  }

  // Check if there's no data (either no transactions for daily or no periods for other views)
  const hasNoData = usePeriods
    ? allPeriods.length === 0
    : visibleTransactions.length === 0;

  if (hasNoData) {
    return (
      <div className="rounded-2xl border border-muted-foreground/20 border-dashed bg-muted/20 p-12 text-center">
        <div className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-muted">
          <Calendar className="h-10 w-10 text-muted-foreground" />
        </div>
        <h3 className="mb-2 font-semibold text-foreground text-lg">
          {t('common.no-results')}
        </h3>
        <p className="text-muted-foreground text-sm">
          {t('workspace-finance-transactions.no-transactions-found')}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Statistics Summary - Only show when filters are active (daily view only uses transactions for stats) */}
      {hasActiveFilter && (stats || isStatsLoading) && !usePeriods && (
        <TransactionStatistics
          transactions={visibleTransactions}
          stats={stats}
          isLoading={isStatsLoading}
          currency={currency}
          exchangeRates={exchangeRates}
        />
      )}

      {groupedTransactions.map((group, groupIndex) => {
        // Use pre-computed period stats if available (for period-based views)
        const hasPeriodStats = !!group.periodStats;

        // Helper to convert a transaction amount to the target currency
        const convertTxAmount = (tx: Transaction): number => {
          const amt = tx.amount || 0;
          if (
            tx.wallet_currency &&
            currency &&
            tx.wallet_currency.toUpperCase() !== currency.toUpperCase() &&
            exchangeRates.length > 0
          ) {
            return (
              convertCurrency(
                amt,
                tx.wallet_currency,
                currency,
                exchangeRates
              ) ?? amt
            );
          }
          return amt;
        };

        // Detect if any transaction requires currency conversion
        const hasConvertedAmounts = group.transactions.some(
          (tx: Transaction) =>
            tx.wallet_currency &&
            currency &&
            tx.wallet_currency.toUpperCase() !== currency.toUpperCase()
        );

        // When mixed currencies exist, always use client-side conversion
        // because server periodStats sum raw amounts without currency conversion
        const useClientSideStats = hasConvertedAmounts;

        // Calculate stats from transactions if not pre-computed (or forced by mixed currencies)
        const dailyTotal =
          hasPeriodStats && !useClientSideStats
            ? group.periodStats!.netTotal
            : group.transactions.reduce(
                (sum: number, transaction: Transaction) => {
                  if (
                    transaction.amount === null &&
                    transaction.is_amount_confidential
                  ) {
                    return sum;
                  }
                  return sum + convertTxAmount(transaction);
                },
                0
              );

        const isPositive = dailyTotal >= 0;

        const hasRedactedAmounts =
          hasPeriodStats && !useClientSideStats
            ? group.periodStats!.hasRedactedAmounts
            : hasConvertedAmounts ||
              group.transactions.some(
                (transaction: Transaction) =>
                  transaction.amount === null &&
                  transaction.is_amount_confidential
              );

        const allAmountsRedacted =
          hasPeriodStats && !useClientSideStats
            ? group.periodStats!.transactionCount > 0 &&
              group.periodStats!.totalIncome === 0 &&
              group.periodStats!.totalExpense === 0 &&
              group.periodStats!.hasRedactedAmounts
            : group.transactions.every(
                (transaction: Transaction) =>
                  transaction.amount === null &&
                  transaction.is_amount_confidential
              );

        const isExpanded = expandedGroups.has(group.date);
        const displayCount = isExpanded ? group.transactions.length : 3;

        // Calculate stats for the group
        const transactionCount = hasPeriodStats
          ? group.periodStats!.transactionCount
          : group.transactions.length;

        let income: number;
        let expense: number;

        if (hasPeriodStats && !useClientSideStats) {
          income = group.periodStats!.totalIncome;
          expense = group.periodStats!.totalExpense;
        } else {
          let incomeSum = 0;
          let expenseSum = 0;
          group.transactions.forEach((transaction: Transaction) => {
            if (
              transaction.amount === null &&
              transaction.is_amount_confidential
            )
              return;
            const converted = convertTxAmount(transaction);
            if (converted > 0) {
              incomeSum += converted;
            } else {
              expenseSum += converted;
            }
          });
          income = incomeSum;
          expense = expenseSum;
        }

        return (
          <div
            key={group.date}
            className={cn(
              'group/group rounded-2xl border border-border/50 bg-card shadow-sm transition-all duration-300',
              'hover:shadow-md'
            )}
            style={{
              animationName: 'fadeInUp',
              animationDuration: '0.4s',
              animationTimingFunction: 'ease-out',
              animationFillMode: 'forwards',
              animationDelay: `${groupIndex * 50}ms`,
            }}
          >
            {/* Date header */}
            <div className="border-border/40 border-b bg-muted/30 px-4 py-3 sm:px-6 sm:py-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4">
                {/* Left: Date info */}
                <div className="flex items-center gap-3 sm:gap-4">
                  <div className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 shadow-sm ring-1 ring-primary/20 sm:flex sm:h-12 sm:w-12">
                    <Calendar className="h-5 w-5 text-primary sm:h-6 sm:w-6" />
                  </div>
                  <div className="space-y-1">
                    <h3 className="font-bold text-foreground text-lg">
                      {group.label}
                    </h3>
                    <div className="flex flex-wrap items-center gap-3 text-muted-foreground text-xs">
                      <Badge
                        variant="secondary"
                        className="font-medium text-xs"
                      >
                        {transactionCount}{' '}
                        {transactionCount === 1
                          ? t('date_groups.transaction')
                          : t('date_groups.transactions')}
                      </Badge>
                      {!allAmountsRedacted && income > 0 && (
                        <div className="flex items-center gap-1">
                          <TrendingUp className="h-3 w-3 text-dynamic-green" />
                          <span className="text-dynamic-green">
                            {areNumbersHidden
                              ? FINANCE_HIDDEN_COMPACT_AMOUNT
                              : Intl.NumberFormat(
                                  getCurrencyLocale(currency || 'USD'),
                                  {
                                    style: 'currency',
                                    currency: currency || 'USD',
                                    notation: 'compact',
                                    maximumFractionDigits: 1,
                                  }
                                ).format(income)}
                          </span>
                        </div>
                      )}
                      {!allAmountsRedacted && expense < 0 && (
                        <div className="flex items-center gap-1">
                          <TrendingDown className="h-3 w-3 text-dynamic-red" />
                          <span className="text-dynamic-red">
                            {areNumbersHidden
                              ? FINANCE_HIDDEN_COMPACT_AMOUNT
                              : Intl.NumberFormat(
                                  getCurrencyLocale(currency || 'USD'),
                                  {
                                    style: 'currency',
                                    currency: currency || 'USD',
                                    notation: 'compact',
                                    maximumFractionDigits: 1,
                                  }
                                ).format(Math.abs(expense))}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right: Daily total + Add transaction */}
                <div className="flex items-center gap-3">
                  {!allAmountsRedacted ? (
                    <div className="flex flex-col items-start gap-1 sm:items-end">
                      <span className="text-muted-foreground text-xs">
                        {t('workspace-finance-transactions.net-total')}
                      </span>
                      <div className="flex items-center gap-2">
                        <div
                          className={cn(
                            'flex h-8 w-8 items-center justify-center rounded-full',
                            isPositive
                              ? 'bg-dynamic-green/10'
                              : 'bg-dynamic-red/10'
                          )}
                        >
                          {isPositive ? (
                            <TrendingUp className="h-4 w-4 text-dynamic-green" />
                          ) : (
                            <TrendingDown className="h-4 w-4 text-dynamic-red" />
                          )}
                        </div>
                        <div
                          className={cn(
                            'font-bold text-xl tabular-nums',
                            areNumbersHidden
                              ? 'text-muted-foreground'
                              : isPositive
                                ? 'text-dynamic-green'
                                : 'text-dynamic-red'
                          )}
                        >
                          {areNumbersHidden
                            ? FINANCE_HIDDEN_AMOUNT
                            : `${hasRedactedAmounts ? '≈ ' : ''}${Intl.NumberFormat(
                                getCurrencyLocale(currency || 'USD'),
                                {
                                  style: 'currency',
                                  currency: currency || 'USD',
                                  minimumFractionDigits: 0,
                                  maximumFractionDigits: 0,
                                  signDisplay: 'always',
                                }
                              ).format(dailyTotal)}`}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <span className="font-medium text-sm italic">
                        {t('workspace-finance-transactions.amount-redacted')}
                      </span>
                    </div>
                  )}

                  {canCreateTransactions && (
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-8 w-8 shrink-0"
                      onClick={() => setCreateForGroupDate(group.date)}
                    >
                      <Plus className="h-4 w-4" />
                      <span className="sr-only">
                        {t('ws-transactions.create')}
                      </span>
                    </Button>
                  )}
                  {canCreateTransactions === false && (
                    <FinancePermissionWarningDialog
                      missingPermissions={['create_transactions']}
                      user={permissionRequestUser}
                      trigger={
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="h-8 w-8 shrink-0"
                        >
                          <Plus className="h-4 w-4" />
                          <span className="sr-only">
                            {t('finance-permission-warning.open_request')}
                          </span>
                        </Button>
                      }
                    />
                  )}
                </div>
              </div>
            </div>

            {/* Content area - Two-column layout on desktop */}
            <div className="flex flex-col lg:flex-row">
              {/* Left: Transactions list */}
              <div className="min-w-0 flex-1 space-y-2 p-3 sm:space-y-3 sm:p-4">
                {group.transactions
                  .slice(0, displayCount)
                  .map((transaction: Transaction) => (
                    <div
                      key={transaction.id}
                      onClick={() => handleTransactionClick(transaction)}
                      className="cursor-pointer"
                    >
                      <TransactionCard
                        transaction={{
                          ...transaction,
                          is_amount_confidential:
                            transaction.is_amount_confidential ?? undefined,
                          is_category_confidential:
                            transaction.is_category_confidential ?? undefined,
                          is_description_confidential:
                            transaction.is_description_confidential ??
                            undefined,
                        }}
                        wsId={wsId}
                        currency={currency}
                        onEdit={() => handleTransactionClick(transaction)}
                        onDelete={() => handleDeleteClick(transaction)}
                        canEdit={canUpdateTransactions}
                        canDelete={canDeleteTransactions}
                        showCreator={!isPersonalWorkspace}
                        isDaily={viewMode === 'daily'}
                      />
                    </div>
                  ))}

                {/* Show more/less button */}
                {group.transactions.length > 3 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full border border-dashed transition-all hover:border-solid hover:bg-muted"
                    onClick={() => toggleGroup(group.date)}
                  >
                    {isExpanded ? (
                      <>
                        <ChevronUp className="h-4 w-4" />
                        {t('common.show-less')}
                      </>
                    ) : (
                      <>
                        <ChevronDown className="h-4 w-4" />
                        {t('common.show-more')} (
                        {group.transactions.length - displayCount}{' '}
                        {t('date_groups.more')})
                      </>
                    )}
                  </Button>
                )}
              </div>

              {/* Right: Period breakdown panel (desktop only) */}
              <aside className="hidden shrink-0 border-border/40 border-l lg:block lg:w-80 xl:w-96">
                <div className="sticky top-4 p-4">
                  <PeriodBreakdownPanel
                    transactions={group.transactions}
                    viewMode={viewMode}
                    periodStart={group.date}
                    currency={currency}
                    timezone={resolvedTimezone}
                    periodStats={group.periodStats}
                    workspaceId={wsId}
                    walletId={walletId}
                  />
                </div>
              </aside>
            </div>
          </div>
        );
      })}

      {/* Auto-load trigger */}
      <div ref={loadMoreRef} className="py-6">
        {isFetchingNextPage && (
          <LoadingRegion srLabel={t('common.loading')} className="space-y-3">
            <Skeleton aria-hidden="true" className="h-20 w-full rounded-2xl" />
            <Skeleton aria-hidden="true" className="h-20 w-full rounded-2xl" />
          </LoadingRegion>
        )}

        {hasNextPage && !isFetchingNextPage && (
          <div className="flex justify-center">
            <Button
              variant="outline"
              size="lg"
              onClick={() => fetchNextPage()}
              className="w-full transition-all hover:scale-105 md:w-auto"
            >
              <ChevronDown className="h-4 w-4" />
              {t('user-data-table.common.load_more')}
            </Button>
          </div>
        )}

        {!hasNextPage &&
          (usePeriods
            ? allPeriods.length > 5
            : visibleTransactions.length > 10) && (
            <div className="rounded-xl border border-dashed bg-muted/20 p-6 text-center">
              <p className="text-muted-foreground text-sm">
                {t('user-data-table.common.end_of_list')}
              </p>
            </div>
          )}
      </div>

      {/* Transaction Edit Dialog */}
      {selectedTransaction && (
        <ModifiableDialogTrigger
          data={selectedTransaction}
          open={isEditDialogOpen}
          title={t('ws-transactions.edit')}
          editDescription={t('ws-transactions.edit_description')}
          setOpen={(open) => {
            if (!open) {
              handleCloseDialog();
            }
          }}
          form={
            <TransactionForm
              wsId={wsId}
              data={selectedTransaction}
              canChangeFinanceWallets={canChangeFinanceWallets}
              canSetFinanceWalletsOnCreate={canSetFinanceWalletsOnCreate}
              canUpdateTransactions={canUpdateTransactions}
              canUpdateConfidentialTransactions={
                canUpdateConfidentialTransactions
              }
              defaultCurrency={currency}
              timezone={resolvedTimezone}
              refreshPageOnFinish={!!walletId}
              permissionRequestUser={permissionRequestUser}
              onFinish={() => {
                handleTransactionUpdate();
                handleCloseDialog();
              }}
            />
          }
        />
      )}

      {/* Create Transaction Dialog (date-prefilled from group header) */}
      {canCreateTransactions && (
        <ModifiableDialogTrigger
          data={{
            wallet_id: walletId,
            taken_at: createForGroupDate ?? undefined,
          }}
          open={!!createForGroupDate}
          title={t('ws-transactions.create')}
          createDescription={t('ws-transactions.create_description')}
          setOpen={(open) => {
            if (!open) setCreateForGroupDate(null);
          }}
          forceDefault
          form={
            <TransactionForm
              wsId={wsId}
              canCreateTransactions={canCreateTransactions}
              canChangeFinanceWallets={canChangeFinanceWallets}
              canSetFinanceWalletsOnCreate={canSetFinanceWalletsOnCreate}
              canCreateConfidentialTransactions={
                canCreateConfidentialTransactions
              }
              defaultCurrency={currency}
              timezone={resolvedTimezone}
              preferInitialWalletSelection={!!walletId}
              refreshPageOnFinish={!!walletId}
              permissionRequestUser={permissionRequestUser}
              onFinish={() => {
                handleTransactionUpdate();
                setCreateForGroupDate(null);
              }}
            />
          }
        />
      )}

      {/* Delete Confirmation Dialog */}
      <AlertDialog
        open={!!transactionToDelete}
        onOpenChange={(open) => !open && setTransactionToDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('ws-transactions.delete')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('ws-transactions.confirm_delete_transaction')}
              {transactionToDelete?.description && (
                <span className="mt-2 block font-medium text-foreground">
                  "{transactionToDelete.description}"
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>
              {t('common.cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmDelete}
              disabled={deleteMutation.isPending}
              className="bg-dynamic-red text-white hover:bg-dynamic-red/90"
            >
              {deleteMutation.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {t('common.deleting')}
                </>
              ) : (
                t('common.delete')
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* CSS animations */}
      <style>{`
        @keyframes fadeInUp {
          from {
            opacity: 0;
            transform: translateY(20px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
      `}</style>
    </div>
  );
}
