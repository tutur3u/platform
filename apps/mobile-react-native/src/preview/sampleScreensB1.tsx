import React from 'react';
import type { Locale } from '../l10n';
import { BillSplitDetailScreen } from '../features/finance/BillSplitDetailScreen';
import { BillSplitsScreen } from '../features/finance/BillSplitsScreen';
import { FinanceBudgetsScreen } from '../features/finance/FinanceBudgetsScreen';
import { FinanceCategoriesScreen } from '../features/finance/FinanceCategoriesScreen';
import { FinanceCheckpointsScreen } from '../features/finance/FinanceCheckpointsScreen';
import { FinanceDebtsScreen } from '../features/finance/FinanceDebtsScreen';
import { FinancePromotionsScreen } from '../features/finance/FinancePromotionsScreen';
import { FinanceRecurringScreen } from '../features/finance/FinanceRecurringScreen';
import { FinanceSettingsScreen } from '../features/finance/FinanceSettingsScreen';
import { FinanceStatsScreen } from '../features/finance/FinanceStatsScreen';
import type { ScreenEntry } from './screenEntry';
import {
  walletOptions,
  categoryOptions,
  checkpointWallets,
  latestCheckpoints,
  checkpointCategories,
  samplePromotions,
  sampleSplitLedger,
  sampleSplits,
  sampleSplitRecord,
  sampleSplitEvents,
} from './sampleFinance';

const noop = () => undefined;
const asyncNoop = async () => undefined;
const pickNullAsync = async () => null;
const SCOPE = 'u-1:ws-1';
const TODAY_ISO = '2026-12-26';
const CHECKED_AT_ISO = '2026-12-26T09:00:00Z';

export function buildScreensB1(locale: Locale): readonly ScreenEntry[] {
  return [
    {
      name: 'FinanceStatsScreen',
      element: (
        <FinanceStatsScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          period="month"
          periodHeading="Dec 2026"
          showAmounts
          summary={{
            openingBalanceLabel: '$4,200.00',
            closingBalanceLabel: '$5,120.00',
            netChangeLabel: '+$920.00',
            incomeLabel: '+$3,600.00',
            expenseLabel: '−$2,680.00',
            trend: [
              {
                key: 'w1',
                label: 'W1',
                balanceLabel: '$4,450',
                ratioPercent: 55,
              },
              {
                key: 'w2',
                label: 'W2',
                balanceLabel: '$4,780',
                ratioPercent: 72,
              },
              {
                key: 'w3',
                label: 'W3',
                balanceLabel: '$4,620',
                ratioPercent: 64,
              },
              {
                key: 'w4',
                label: 'W4',
                balanceLabel: '$5,120',
                ratioPercent: 92,
              },
            ],
            categories: [
              {
                id: 'cat-1',
                name: 'Groceries',
                kind: 'expense',
                tone: 'green',
                amountLabel: '$640.00',
                sharePercent: 24,
              },
              {
                id: 'cat-2',
                name: 'Housing',
                kind: 'expense',
                tone: 'blue',
                amountLabel: '$1,450.00',
                sharePercent: 54,
              },
              {
                id: 'cat-3',
                name: 'Salary',
                kind: 'income',
                tone: 'teal',
                amountLabel: '$3,600.00',
                sharePercent: 100,
              },
            ],
          }}
          onToggleAmounts={noop}
          onPeriodChange={noop}
          onPreviousPeriod={noop}
          onNextPeriod={noop}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'FinanceDebtsScreen',
      element: (
        <FinanceDebtsScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          currency="USD"
          todayIso={TODAY_ISO}
          showAmounts
          canManage
          wallets={walletOptions}
          typeFilter="all"
          statusFilter="all"
          summary={{
            youOweLabel: '$650.00',
            owedToYouLabel: '$320.00',
            netPositionLabel: '−$330.00',
          }}
          debts={[
            {
              id: 'debt-1',
              name: 'Studio Equipment Plan',
              type: 'debt',
              status: 'active',
              currency: 'USD',
              counterparty: 'North Audio Co.',
              walletId: 'w-1',
              walletName: 'Main Checking',
              principalLabel: '$1,000.00',
              principalRaw: '1000',
              paidLabel: '$350.00',
              remainingLabel: '$650.00',
              repaidPercent: 35,
              interestRate: '4.5',
              interestType: 'simple',
              startDate: '2026-09-01',
              dueDate: '2027-03-01',
              startDateLabel: 'Sep 1, 2026',
              dueDateLabel: 'Mar 1, 2027',
            },
            {
              id: 'debt-2',
              name: 'Conference Ticket Split',
              type: 'loan',
              status: 'active',
              currency: 'USD',
              counterparty: 'Minh Tran',
              principalLabel: '$320.00',
              principalRaw: '320',
              paidLabel: '$0.00',
              remainingLabel: '$320.00',
              repaidPercent: 0,
              startDate: '2026-12-10',
              dueDate: '2026-12-31',
              startDateLabel: 'Dec 10, 2026',
              dueDateLabel: 'Dec 31, 2026',
            },
          ]}
          onToggleAmounts={noop}
          onTypeFilterChange={noop}
          onStatusFilterChange={noop}
          onSaveDebt={noop}
          onMarkPaid={noop}
          onDeleteDebt={noop}
          onPickStartDate={pickNullAsync}
          onPickDueDate={pickNullAsync}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'FinanceRecurringScreen',
      element: (
        <FinanceRecurringScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          currency="USD"
          todayIso={TODAY_ISO}
          activeTab="upcoming"
          showAmounts
          canManage
          wallets={walletOptions}
          categories={categoryOptions}
          summary={{
            expectedInLabel: '+$3,600.00',
            expectedOutLabel: '−$1,520.00',
          }}
          rules={[
            {
              id: 'rec-1',
              name: 'Monthly Rent',
              currency: 'USD',
              amountLabel: '−$1,450.00',
              amountRaw: '-1450',
              isExpense: true,
              frequency: 'monthly',
              nextDateLabel: 'Jan 1, 2027',
              startDate: '2026-01-01',
              startDateLabel: 'Jan 1, 2026',
              walletId: 'w-1',
              walletName: 'Main Checking',
              categoryId: 'cat-2',
              categoryName: 'Utilities',
              isActive: true,
            },
            {
              id: 'rec-2',
              name: 'Payroll Deposit',
              currency: 'USD',
              amountLabel: '+$3,600.00',
              amountRaw: '3600',
              isExpense: false,
              frequency: 'monthly',
              nextDateLabel: 'Dec 30, 2026',
              startDate: '2026-01-30',
              startDateLabel: 'Jan 30, 2026',
              walletId: 'w-1',
              walletName: 'Main Checking',
              categoryId: 'cat-3',
              categoryName: 'Salary',
              isActive: true,
            },
          ]}
          onTabChange={noop}
          onToggleAmounts={noop}
          onSaveRule={noop}
          onDeleteRule={noop}
          onPickStartDate={pickNullAsync}
          onPickEndDate={pickNullAsync}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'FinanceBudgetsScreen',
      element: (
        <FinanceBudgetsScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          currency="USD"
          todayIso={TODAY_ISO}
          showAmounts
          canManage
          wallets={walletOptions}
          categories={categoryOptions}
          monthlySummaries={[
            {
              currency: 'USD',
              spentLabel: '$1,040.00',
              limitLabel: '$1,500.00',
              remainingLabel: '$460.00',
              usedPercent: 69,
              health: 'on_track',
            },
          ]}
          budgets={[
            {
              id: 'bdg-1',
              name: 'Groceries',
              period: 'monthly',
              periodLabel: 'Dec 2026',
              currency: 'USD',
              limitLabel: '$700.00',
              spentLabel: '$590.00',
              remainingLabel: '$110.00',
              perDayLabel: '$22.00 / day',
              limitRaw: '700',
              usedPercent: 84,
              health: 'near_limit',
              daysLeft: 5,
              alertThresholdPercent: 80,
              startDate: '2026-12-01',
              startDateLabel: 'Dec 1, 2026',
              walletId: 'w-1',
              categoryId: 'cat-1',
            },
            {
              id: 'bdg-2',
              name: 'Utilities & Internet',
              period: 'monthly',
              periodLabel: 'Dec 2026',
              currency: 'USD',
              limitLabel: '$300.00',
              spentLabel: '$180.00',
              remainingLabel: '$120.00',
              limitRaw: '300',
              usedPercent: 60,
              health: 'on_track',
              daysLeft: 5,
              alertThresholdPercent: 85,
              startDate: '2026-12-01',
              startDateLabel: 'Dec 1, 2026',
              categoryId: 'cat-2',
            },
          ]}
          onToggleAmounts={noop}
          onSaveBudget={noop}
          onDeleteBudget={noop}
          onPickStartDate={pickNullAsync}
          onPickEndDate={pickNullAsync}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'FinanceCategoriesScreen',
      element: (
        <FinanceCategoriesScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          canManage
          canManageCategories
          canManageTags
          categories={[
            {
              id: 'cat-1',
              name: 'Groceries',
              kind: 'expense',
              tone: 'green',
              icon: 'cart-outline',
              transactionCount: 14,
              totalAmountLabel: '$590.00',
            },
            {
              id: 'cat-2',
              name: 'Utilities',
              kind: 'expense',
              tone: 'blue',
              icon: 'flash-outline',
              transactionCount: 4,
              totalAmountLabel: '$180.00',
            },
            {
              id: 'cat-3',
              name: 'Salary',
              kind: 'income',
              tone: 'teal',
              icon: 'cash-outline',
              transactionCount: 2,
              totalAmountLabel: '$3,600.00',
            },
          ]}
          tags={[
            {
              id: 'tag-1',
              name: 'Reimbursable',
              tone: 'orange',
              description: 'Expenses to submit on Friday.',
              transactionCount: 5,
            },
            {
              id: 'tag-2',
              name: 'Shared',
              tone: 'purple',
              description: 'Household shared bills.',
              transactionCount: 8,
            },
          ]}
          onSaveCategory={noop}
          onDeleteCategory={noop}
          onSaveTag={noop}
          onDeleteTag={noop}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'FinanceCheckpointsScreen',
      element: (
        <FinanceCheckpointsScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          wallets={checkpointWallets}
          latestCheckpoints={latestCheckpoints}
          categories={checkpointCategories}
          defaultCheckedAtIso={CHECKED_AT_ISO}
          showAmounts
          canCreateWallets
          canUpdateWallets
          canViewTransactions
          canCreateTransactions
          onToggleAmounts={noop}
          onCreateWallet={noop}
          onOpenWallet={noop}
          onOpenWalletDetail={noop}
          onSetWalletArchived={noop}
          onSaveBatchCheckpoints={noop}
          onSaveCheckpoint={noop}
          onDeleteCheckpoint={noop}
          onReconcileCheckpoint={noop}
          onToggleReview={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'FinanceSettingsScreen',
      element: (
        <FinanceSettingsScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          showAmounts
          onChangeShowAmounts={noop}
          onOpenOfflineData={noop}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'FinancePromotionsScreen',
      element: (
        <FinancePromotionsScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          currency="USD"
          promotions={samplePromotions}
          showAmounts
          canCreatePromotion
          canUpdatePromotion
          canDeletePromotion
          onRefresh={noop}
          onToggleAmounts={noop}
          onSavePromotion={noop}
          onDeletePromotion={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'BillSplitsScreen',
      element: (
        <BillSplitsScreen
          enabled
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          currency="USD"
          minorDigits={2}
          splits={sampleSplits}
          showAmounts
          canCreateTransaction
          onRefresh={noop}
          onToggleAmounts={noop}
          onOpenSplit={noop}
          onSearchPeople={async () => []}
          onPreviewSplit={async () => sampleSplitLedger}
          onCreateSplit={asyncNoop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'BillSplitDetailScreen',
      element: (
        <BillSplitDetailScreen
          enabled
          scopeKey={SCOPE}
          workspaceId="ws-1"
          splitId="bs-1"
          status="ready"
          locale={locale}
          split={sampleSplitRecord}
          shareOrigin="https://example.com"
          showAmounts
          activityStatus="ready"
          events={sampleSplitEvents}
          onToggleAmounts={noop}
          onCopyLink={noop}
          onOpenSettlement={noop}
          onOpenParticipant={noop}
          onRetry={noop}
          onRetryActivity={noop}
          onAddComment={asyncNoop}
          onRecordSettlement={asyncNoop}
          onConfirmPayment={asyncNoop}
          onPickProof={pickNullAsync}
          onLoadProof={pickNullAsync}
          onBack={noop}
        />
      ),
    },
  ];
}
