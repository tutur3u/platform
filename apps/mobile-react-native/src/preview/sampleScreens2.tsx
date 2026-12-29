import React from 'react';
import type { Locale } from '../l10n';
import { CategoryListScreen } from '../features/finance/CategoryListScreen';
import { FinanceOverviewScreen } from '../features/finance/FinanceOverviewScreen';
import { TransactionDetailScreen } from '../features/finance/TransactionDetailScreen';
import { TransactionFormScreen } from '../features/finance/TransactionFormScreen';
import { TransactionListScreen } from '../features/finance/TransactionListScreen';
import { WalletDetailScreen } from '../features/finance/WalletDetailScreen';
import { WalletListScreen } from '../features/finance/WalletListScreen';
import { HabitLogSheet } from '../features/habits/HabitLogSheet';
import { HabitsScreen } from '../features/habits/HabitsScreen';
import { MailComposeScreen } from '../features/mail/MailComposeScreen';
import { MailListScreen } from '../features/mail/MailListScreen';
import { MailMessageScreen } from '../features/mail/MailMessageScreen';
import { NoteEditorScreen } from '../features/notes/NoteEditorScreen';
import { NoteListScreen } from '../features/notes/NoteListScreen';
import { NotificationsScreen } from '../features/notifications/NotificationsScreen';
import { OnboardingScreen } from '../features/onboarding/OnboardingScreen';
import { ProfileScreen } from '../features/profile/ProfileScreen';
import { AppearanceScreen } from '../features/settings/AppearanceScreen';
import { LanguageScreen } from '../features/settings/LanguageScreen';
import { SettingsScreen } from '../features/settings/SettingsScreen';
import { MyTasksScreen } from '../features/tasks/MyTasksScreen';
import { ManualTimeEntryScreen } from '../features/time_tracker/ManualTimeEntryScreen';
import { TimeTrackerScreen } from '../features/time_tracker/TimeTrackerScreen';
import { WorkspaceSwitcherScreen } from '../features/workspace/WorkspaceSwitcherScreen';
import type { ScreenEntry } from './screenEntry';

const noop = () => undefined;

const baseTxValues = {
  amount: '',
  destinationAmount: '',
  walletId: 'w-1',
  destinationWalletId: null as string | null,
  categoryId: null as string | null,
  dateLabel: null as string | null,
  description: '',
  reportOptIn: true,
  isAmountConfidential: false,
  isDescriptionConfidential: false,
  isCategoryConfidential: false,
};

const usdWallet = {
  id: 'w-1',
  name: 'USD',
  type: 'STANDARD' as const,
  currency: 'USD',
  balance: '100',
};

const sampleWallets = [
  usdWallet,
  {
    id: 'w-2',
    name: 'VND',
    type: 'STANDARD' as const,
    currency: 'VND',
    balance: '100000',
  },
];

const sampleCategories = [{ id: 'cat-1', name: 'Food', isExpense: true }];

export function buildScreensPart2(locale: Locale): readonly ScreenEntry[] {
  const onboardingValues = {
    displayName: '',
    language: locale,
    themeMode: 'system' as const,
    spaceChoice: 'withTeam' as const,
    workspaceName: '',
    interests: [] as const,
  };

  return [
    {
      name: 'CategoryListScreen',
      element: (
        <CategoryListScreen
          status="ready"
          locale={locale}
          categories={sampleCategories}
          workspaceCurrency="USD"
          filter="all"
          onFilterChange={noop}
          onToggleAmounts={noop}
        />
      ),
    },
    {
      name: 'FinanceOverviewScreen',
      element: (
        <FinanceOverviewScreen
          status="ready"
          locale={locale}
          workspaceCurrency="USD"
          totalBalance="100"
          wallets={[]}
          monthLabel="Dec"
          recentTransactions={[]}
          onToggleAmounts={noop}
          onOpenWallet={noop}
          onOpenAllTransactions={noop}
          onOpenTransaction={noop}
        />
      ),
    },
    {
      name: 'TransactionDetailScreen',
      element: (
        <TransactionDetailScreen
          status="ready"
          locale={locale}
          transaction={{
            id: 'tx-1',
            walletId: 'w-1',
            walletName: 'Cash',
            currency: 'USD',
            amount: '-10',
            kind: 'expense',
            takenAtLabel: 'Dec 25',
            dateGroupKey: '2026-12-25',
            dateGroupLabel: 'Dec 25',
            reportOptIn: true,
          }}
          onToggleAmounts={noop}
        />
      ),
    },
    {
      name: 'TransactionFormScreen (transfer)',
      element: (
        <TransactionFormScreen
          status="ready"
          locale={locale}
          mode="create"
          values={{
            ...baseTxValues,
            kind: 'transfer',
            destinationWalletId: 'w-2',
            reportOptIn: false,
          }}
          wallets={sampleWallets}
          categories={sampleCategories}
          onChange={noop}
          onPressDate={noop}
          onSave={noop}
        />
      ),
    },
    {
      name: 'TransactionFormScreen (expense)',
      element: (
        <TransactionFormScreen
          status="ready"
          locale={locale}
          mode="create"
          values={{ ...baseTxValues, kind: 'expense' }}
          wallets={sampleWallets}
          categories={sampleCategories}
          onChange={noop}
          onPressDate={noop}
          onSave={noop}
        />
      ),
    },
    {
      name: 'TransactionListScreen',
      element: (
        <TransactionListScreen
          status="ready"
          locale={locale}
          periodLabel="Dec 2026"
          transactions={[]}
          wallets={[]}
          categories={[]}
          searchQuery=""
          onSearchQueryChange={noop}
          kindFilter="all"
          onKindFilterChange={noop}
          selectedWalletId={null}
          onSelectWalletId={noop}
          selectedCategoryId={null}
          onSelectCategoryId={noop}
          onClearFilters={noop}
          onToggleAmounts={noop}
          onOpenTransaction={noop}
        />
      ),
    },
    {
      name: 'WalletDetailScreen',
      element: (
        <WalletDetailScreen
          status="ready"
          locale={locale}
          wallet={usdWallet}
          workspaceCurrency="USD"
          periodLabel="Dec 2026"
          transactions={[]}
          onToggleAmounts={noop}
          onOpenTransaction={noop}
        />
      ),
    },
    {
      name: 'WalletListScreen',
      element: (
        <WalletListScreen
          status="ready"
          locale={locale}
          wallets={[]}
          searchQuery=""
          onSearchQueryChange={noop}
          onToggleAmounts={noop}
          onOpenWallet={noop}
        />
      ),
    },
    {
      name: 'HabitsScreen',
      element: (
        <HabitsScreen
          status="ready"
          locale={locale}
          activeTab="overview"
          onTabChange={noop}
          searchQuery=""
          onSearchChange={noop}
          habits={[
            {
              id: 'h-1',
              name: 'Water',
              streak: 1,
              target: 8,
              todayTotal: 2,
              doneToday: false,
            },
          ]}
          onQuickCheck={noop}
          onLogEntry={noop}
        />
      ),
    },
    {
      name: 'HabitLogSheet',
      element: (
        <HabitLogSheet
          visible
          habitId="h-1"
          habitName="Water"
          initialTotal={2}
          entryDateLabel="2026-12-25"
          locale={locale}
          onPressEntryDate={noop}
          onLogEntry={noop}
          onClose={noop}
        />
      ),
    },
    {
      name: 'MailComposeScreen',
      element: (
        <MailComposeScreen
          status="ready"
          locale={locale}
          fromAddress="me@tuturuuu.com"
          onSend={noop}
        />
      ),
    },
    {
      name: 'MailListScreen',
      element: (
        <MailListScreen
          status="ready"
          locale={locale}
          activeFilter="all"
          onFilterChange={noop}
          searchQuery=""
          onSearchChange={noop}
          threads={[]}
          onSelectThread={noop}
        />
      ),
    },
    {
      name: 'MailMessageScreen',
      element: (
        <MailMessageScreen
          status="ready"
          locale={locale}
          message={{
            id: 'm-1',
            subject: 'Hi',
            from: 'a@b.test',
            to: ['c@d.test'],
            dateLabel: 'Dec 25',
            bodyPlainText: 'Hello',
          }}
        />
      ),
    },
    {
      name: 'NoteEditorScreen',
      element: (
        <NoteEditorScreen status="ready" locale={locale} onSave={noop} />
      ),
    },
    {
      name: 'NoteListScreen',
      element: (
        <NoteListScreen
          status="ready"
          locale={locale}
          activeTab="inbox"
          onTabChange={noop}
          searchQuery=""
          onSearchChange={noop}
          notes={[]}
          onSelectNote={noop}
        />
      ),
    },
    {
      name: 'NotificationsScreen',
      element: (
        <NotificationsScreen
          status="ready"
          locale={locale}
          activeFilter="all"
          onFilterChange={noop}
          items={[]}
          unreadCount={0}
          onPressItem={noop}
        />
      ),
    },
    {
      name: 'OnboardingScreen (profile step)',
      element: (
        <OnboardingScreen
          status="ready"
          locale={locale}
          step={0}
          values={onboardingValues}
          onChange={noop}
          onPrimary={noop}
          onSkip={noop}
          onSelectNext={noop}
        />
      ),
    },
    {
      name: 'OnboardingScreen (team step)',
      element: (
        <OnboardingScreen
          status="ready"
          locale={locale}
          step={1}
          values={{ ...onboardingValues, displayName: 'An' }}
          onChange={noop}
          onPrimary={noop}
          onSkip={noop}
          onSelectNext={noop}
        />
      ),
    },
    {
      name: 'ProfileScreen',
      element: (
        <ProfileScreen
          status="ready"
          locale={locale}
          profile={{
            id: 'u-1',
            displayName: 'An',
            fullName: 'An Le',
            email: 'an@tuturuuu.com',
            hasAvatar: false,
          }}
          onSaveProfile={noop}
        />
      ),
    },
    {
      name: 'AppearanceScreen',
      element: (
        <AppearanceScreen
          status="ready"
          locale={locale}
          preferences={{
            themeMode: 'system',
            sorbetEnabled: true,
            preset: 'sorbet',
            radius: 'soft',
            density: 'comfortable',
          }}
          onChangeThemeMode={noop}
          onToggleSorbet={noop}
          onChangePreset={noop}
          onChangeRadius={noop}
          onChangeDensity={noop}
          onReset={noop}
        />
      ),
    },
    {
      name: 'LanguageScreen',
      element: (
        <LanguageScreen
          status="ready"
          locale={locale}
          selected="system"
          onSelect={noop}
        />
      ),
    },
    {
      name: 'SettingsScreen',
      element: (
        <SettingsScreen
          status="ready"
          locale={locale}
          searchQuery=""
          onSearchQueryChange={noop}
          onSelectDestination={noop}
        />
      ),
    },
    {
      name: 'MyTasksScreen',
      element: (
        <MyTasksScreen
          status="ready"
          locale={locale}
          tasks={[]}
          searchQuery=""
          onSearchQueryChange={noop}
          selectedPriority={null}
          onSelectPriority={noop}
          selectedBoardId={null}
          onSelectBoardId={noop}
          collapsedSections={[]}
          onToggleSection={noop}
          onOpenTask={noop}
          onCompleteTask={noop}
        />
      ),
    },
    {
      name: 'ManualTimeEntryScreen',
      element: (
        <ManualTimeEntryScreen
          status="ready"
          locale={locale}
          categories={[]}
          startMs={1_000_000}
          endMs={2_000_000}
          startLabel="09:00"
          endLabel="10:00"
          onPressStartTime={noop}
          onPressEndTime={noop}
          onSave={noop}
        />
      ),
    },
    {
      name: 'TimeTrackerScreen',
      element: (
        <TimeTrackerScreen
          status="ready"
          locale={locale}
          todayTotalMs={0}
          weekTotalMs={0}
          runningTimer={null}
          sessions={[]}
          categories={[]}
          onStartTimer={noop}
        />
      ),
    },
    {
      name: 'WorkspaceSwitcherScreen',
      element: (
        <WorkspaceSwitcherScreen
          status="ready"
          locale={locale}
          workspaces={[]}
          currentWorkspaceId={null}
          searchQuery=""
          onSearchQueryChange={noop}
          onSelectWorkspace={noop}
        />
      ),
    },
  ];
}
