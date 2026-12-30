import React from 'react';
import type { Locale } from '../l10n';
import { HabitDetailScreen } from '../features/habits/HabitDetailScreen';
import { HabitFormScreen } from '../features/habits/HabitFormScreen';
import { StorefrontDetailScreen } from '../features/storefront/StorefrontDetailScreen';
import { StorefrontFormScreen } from '../features/storefront/StorefrontFormScreen';
import { StorefrontListScreen } from '../features/storefront/StorefrontListScreen';
import { StorefrontListingFormScreen } from '../features/storefront/StorefrontListingFormScreen';
import type {
  Storefront,
  StorefrontListing,
  StorefrontProductOption,
} from '../features/storefront/types';
import { FocusTimerScreen } from '../features/time_tracker/FocusTimerScreen';
import { TimeGoalsScreen } from '../features/time_tracker/TimeGoalsScreen';
import { TimeRequestsScreen } from '../features/time_tracker/TimeRequestsScreen';
import { TimeStatsScreen } from '../features/time_tracker/TimeStatsScreen';
import type { ScreenEntry } from './screenEntry';

const noop = () => undefined;
const pickNullAsync = async () => null;
const fixedNow = () => new Date('2026-12-26T09:00:00Z');
const SCOPE = 'u-1:ws-1';

const sampleStorefronts: readonly Storefront[] = [
  {
    id: 'sf-1',
    name: 'North Market',
    slug: 'north-market',
    description: 'Daily roasted beans and brewing gear.',
    currency: 'USD',
    status: 'published',
    visibility: 'public',
    checkoutMode: 'disabled',
    themePreset: 'editorial',
    layoutStyle: 'grid',
    surfaceStyle: 'soft',
    cornerStyle: 'rounded',
    showInventoryBadges: true,
    analyticsEnabled: true,
    listingsCount: 3,
  },
  {
    id: 'sf-2',
    name: 'Studio Supply',
    slug: 'studio-supply',
    description: 'Notebooks and desk accessories.',
    currency: 'USD',
    status: 'draft',
    visibility: 'private',
    checkoutMode: 'disabled',
    themePreset: 'minimal',
    layoutStyle: 'list',
    surfaceStyle: 'solid',
    cornerStyle: 'compact',
    showInventoryBadges: false,
    analyticsEnabled: true,
    listingsCount: 2,
  },
  {
    id: 'sf-3',
    name: 'Weekend Pop-Up',
    slug: 'weekend-pop-up',
    description: 'Seasonal bundles.',
    currency: 'VND',
    status: 'paused',
    visibility: 'public',
    checkoutMode: 'disabled',
    themePreset: 'boutique',
    layoutStyle: 'feature',
    surfaceStyle: 'glass',
    cornerStyle: 'soft',
    showInventoryBadges: true,
    analyticsEnabled: false,
    listingsCount: 1,
  },
];

const sampleListings: readonly StorefrontListing[] = [
  {
    id: 'lst-1',
    productId: 'prod-1',
    unitId: 'unit-1',
    warehouseId: 'wh-1',
    title: 'House Roast 250g',
    description: 'Medium roast whole beans.',
    price: 1800,
    compareAtPrice: 2200,
    status: 'published',
    maxPerOrder: 5,
    sortOrder: 1,
  },
  {
    id: 'lst-2',
    productId: 'prod-2',
    unitId: 'unit-2',
    warehouseId: 'wh-1',
    title: 'Ceramic Pour-Over Dripper',
    description: 'Ribbed ceramic cone for V60 filters.',
    price: 2800,
    compareAtPrice: null,
    status: 'published',
    maxPerOrder: 2,
    sortOrder: 2,
  },
  {
    id: 'lst-3',
    productId: 'prod-1',
    unitId: 'unit-1',
    warehouseId: 'wh-2',
    title: 'Tasting Pack',
    description: 'Three 100g sample bags.',
    price: 2400,
    compareAtPrice: 2700,
    status: 'draft',
    maxPerOrder: 3,
    sortOrder: 3,
  },
];

const sampleStorefrontProducts: readonly StorefrontProductOption[] = [
  {
    id: 'prod-1',
    name: 'House Roast Beans',
    stockRows: [
      {
        unitId: 'unit-1',
        unitName: 'Bag 250g',
        warehouseId: 'wh-1',
        warehouseName: 'Central Hub',
        amount: 42,
        price: 18,
      },
      {
        unitId: 'unit-1',
        unitName: 'Bag 250g',
        warehouseId: 'wh-2',
        warehouseName: 'East Annex',
        amount: 16,
        price: 18,
      },
    ],
  },
  {
    id: 'prod-2',
    name: 'Ceramic Dripper',
    stockRows: [
      {
        unitId: 'unit-2',
        unitName: 'Box',
        warehouseId: 'wh-1',
        warehouseName: 'Central Hub',
        amount: 12,
        price: 28,
      },
    ],
  },
];

export function buildScreensB3(locale: Locale): readonly ScreenEntry[] {
  return [
    {
      name: 'HabitFormScreen',
      element: (
        <HabitFormScreen
          status="ready"
          scopeKey={SCOPE}
          locale={locale}
          defaultStartDate="2026-12-26"
          canManage
          initialValues={{
            id: 'hab-1',
            name: 'Daily hydration',
            description: 'Drink 8 glasses of water each day.',
            composerMode: 'quick_increment',
            trackingMode: 'daily_summary',
            aggregation: 'sum',
            targetPeriod: 'daily',
            targetOperator: 'gte',
            targetValue: '8',
            startDate: '2026-12-01',
            quickAddValues: '1, 2',
            freezeAllowance: '2',
            recoveryWindow: '3',
            isActive: true,
          }}
          onSave={noop}
          onPickStartDate={pickNullAsync}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'HabitDetailScreen',
      element: (
        <HabitDetailScreen
          status="ready"
          scopeKey={SCOPE}
          locale={locale}
          isPersonalWorkspace={false}
          canManage
          tracker={{
            id: 'hab-1',
            name: 'Daily hydration',
            description: 'Drink 8 glasses of water each day.',
            currentStreakLabel: '12d',
            bestStreakLabel: '21d',
            consistencyLabel: '88%',
            todayProgressLabel: '6 / 8 glasses',
            targetMet: false,
            canRepairStreak: true,
            canUseFreeze: true,
            recoveryPeriodStart: '2026-12-25',
            entries: [
              {
                id: 'he-1',
                dateLabel: '2026-12-26',
                valueLabel: '6 glasses',
                note: 'Morning and lunch bottles.',
                tags: ['morning', 'desk'],
              },
              {
                id: 'he-2',
                dateLabel: '2026-12-25',
                valueLabel: '8 glasses',
                note: 'Hit target before dinner.',
                tags: ['complete'],
              },
              {
                id: 'he-3',
                dateLabel: '2026-12-24',
                valueLabel: '9 glasses',
                note: null,
                tags: ['workout'],
              },
            ],
            leaderboard: [
              {
                id: 'lb-1',
                rank: 1,
                memberName: 'Minh Tran',
                streakLabel: '18d',
                valueLabel: '62 glasses',
              },
              {
                id: 'lb-2',
                rank: 2,
                memberName: 'Linh Pham',
                streakLabel: '12d',
                valueLabel: '54 glasses',
              },
              {
                id: 'lb-3',
                rank: 3,
                memberName: 'Khoa Nguyen',
                streakLabel: '9d',
                valueLabel: '48 glasses',
              },
            ],
          }}
          onLogEntry={noop}
          onEditTracker={noop}
          onArchiveTracker={noop}
          onDeleteEntry={noop}
          onStreakAction={noop}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'StorefrontListScreen',
      element: (
        <StorefrontListScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          storefronts={sampleStorefronts}
          searchQuery=""
          onSearchChange={noop}
          statusFilter="all"
          onStatusFilterChange={noop}
          canManage
          onRefresh={noop}
          onSelectStorefront={noop}
          onCreateStorefront={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'StorefrontDetailScreen',
      element: (
        <StorefrontDetailScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          storefront={sampleStorefronts[0] ?? null}
          listings={sampleListings}
          hasStockedProducts
          canManage
          onRefresh={noop}
          onPreview={noop}
          onEditStorefront={noop}
          onDeleteStorefront={noop}
          onCreateListing={noop}
          onEditListing={noop}
          onDeleteListing={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'StorefrontFormScreen',
      element: (
        <StorefrontFormScreen
          status="ready"
          locale={locale}
          scopeKey={SCOPE}
          canManage
          initialStorefront={sampleStorefronts[0] ?? null}
          onSave={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'StorefrontListingFormScreen',
      element: (
        <StorefrontListingFormScreen
          status="ready"
          locale={locale}
          currency="USD"
          scopeKey={SCOPE}
          canManage
          products={sampleStorefrontProducts}
          initialListing={sampleListings[0] ?? null}
          onSave={noop}
          onRetry={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'TimeStatsScreen',
      element: (
        <TimeStatsScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          scope="personal"
          period="week"
          periodHeading="Dec 21 - Dec 27, 2026"
          timeZone="Asia/Ho_Chi_Minh"
          anchorDate="2026-12-26"
          canSelectPeriod
          now={fixedNow}
          summary={{
            todayLabel: '3h 20m',
            weekLabel: '24h 15m',
            monthLabel: '98h 40m',
            streakLabel: '6d',
            periodTotalLabel: '24h 15m',
            periodBreakLabel: '1h 10m',
            activeUsersCount: 4,
            totalSessionsCount: 14,
            runningSessionsCount: 1,
            trackedThisYearLabel: '1,120h tracked in 2026',
            heatmapDays: [
              {
                dateKey: '2026-12-21',
                label: 'Mon Dec 21',
                level: 2,
                durationLabel: '4h 10m',
              },
              {
                dateKey: '2026-12-22',
                label: 'Tue Dec 22',
                level: 3,
                durationLabel: '6h 05m',
              },
              {
                dateKey: '2026-12-23',
                label: 'Wed Dec 23',
                level: 4,
                durationLabel: '7h 20m',
              },
              {
                dateKey: '2026-12-24',
                label: 'Thu Dec 24',
                level: 1,
                durationLabel: '3h 20m',
              },
              {
                dateKey: '2026-12-25',
                label: 'Fri Dec 25',
                level: 0,
                durationLabel: '0m',
              },
              {
                dateKey: '2026-12-26',
                label: 'Sat Dec 26',
                level: 2,
                durationLabel: '3h 20m',
              },
            ],
            sessions: [
              {
                id: 'ts-1',
                title: 'Mobile navigation refactor',
                categoryName: 'Engineering',
                categoryTone: 'blue',
                userName: 'An Le',
                durationLabel: '2h 10m',
                breakDurationLabel: '15m',
                timeRangeLabel: '09:00 - 11:25',
              },
              {
                id: 'ts-2',
                title: 'Design system review',
                categoryName: 'Design',
                categoryTone: 'purple',
                userName: 'An Le',
                durationLabel: '1h 10m',
                timeRangeLabel: '13:30 - 14:40',
              },
              {
                id: 'ts-3',
                title: 'Sprint planning notes',
                categoryName: 'Operations',
                categoryTone: 'teal',
                userName: 'An Le',
                durationLabel: '45m',
                timeRangeLabel: '15:00 - 15:45',
              },
            ],
          }}
          searchQuery=""
          onScopeChange={noop}
          onPeriodChange={noop}
          onPreviousPeriod={noop}
          onNextPeriod={noop}
          onSelectPeriodDate={noop}
          onSearchChange={noop}
          onSelectSession={noop}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'TimeGoalsScreen',
      element: (
        <TimeGoalsScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          canManage
          categories={[
            { id: 'tcat-1', name: 'Engineering' },
            { id: 'tcat-2', name: 'Design' },
            { id: 'tcat-3', name: 'Operations' },
          ]}
          goals={[
            {
              id: 'tg-1',
              categoryId: null,
              categoryName: null,
              dailyTargetMinutes: 360,
              weeklyTargetMinutes: 1800,
              dailyProgressLabel: '4h 15m / 6h',
              weeklyProgressLabel: '22h / 30h',
              dailyPercent: 71,
              weeklyPercent: 73,
              isActive: true,
            },
            {
              id: 'tg-2',
              categoryId: 'tcat-1',
              categoryName: 'Engineering',
              dailyTargetMinutes: 240,
              weeklyTargetMinutes: 1200,
              dailyProgressLabel: '3h / 4h',
              weeklyProgressLabel: '16h / 20h',
              dailyPercent: 75,
              weeklyPercent: 80,
              isActive: true,
            },
            {
              id: 'tg-3',
              categoryId: 'tcat-2',
              categoryName: 'Design',
              dailyTargetMinutes: 90,
              weeklyTargetMinutes: null,
              dailyProgressLabel: '45m / 1h 30m',
              weeklyProgressLabel: null,
              dailyPercent: 50,
              weeklyPercent: null,
              isActive: false,
            },
          ]}
          onSaveGoal={noop}
          onDeleteGoal={noop}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'TimeRequestsScreen',
      element: (
        <TimeRequestsScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          statusFilter="pending"
          selectedUserId={null}
          isManager
          canManage
          statusChangeGracePeriodMinutes={30}
          now={fixedNow}
          users={[
            { id: 'u-1', name: 'An Le' },
            { id: 'u-2', name: 'Minh Tran' },
            { id: 'u-3', name: 'Linh Pham' },
          ]}
          requests={[
            {
              id: 'tr-1',
              title: 'Client onboarding call',
              description: 'Logged manually after unstable travel connection.',
              requesterName: 'Minh Tran',
              status: 'pending',
              timeRangeLabel: 'Dec 25 · 14:00 - 15:30',
              durationLabel: '1h 30m',
              proofImageCount: 0,
              proofImageUrls: [],
              canEdit: true,
              comments: [
                {
                  id: 'trc-1',
                  authorName: 'Minh Tran',
                  content: 'Added meeting summary in workspace notes.',
                  createdAtLabel: 'Dec 25, 16:00',
                  createdAt: '2026-12-25T09:00:00Z',
                  canEdit: false,
                  canDelete: false,
                },
              ],
            },
            {
              id: 'tr-2',
              title: 'Release verification pass',
              description: 'Checked build logs after hours.',
              requesterName: 'Linh Pham',
              status: 'needs_info',
              timeRangeLabel: 'Dec 24 · 19:00 - 20:15',
              durationLabel: '1h 15m',
              proofImageCount: 0,
              proofImageUrls: [],
              needsInfoReason: 'Please confirm the linked task ticket.',
              canResubmit: true,
              canEdit: true,
            },
            {
              id: 'tr-3',
              title: 'Inventory count reconciliation',
              requesterName: 'An Le',
              status: 'approved',
              timeRangeLabel: 'Dec 23 · 10:00 - 11:45',
              durationLabel: '1h 45m',
              proofImageCount: 0,
              proofImageUrls: [],
              approvedAt: '2026-12-26T08:45:00Z',
              canRevertStatus: true,
            },
          ]}
          onStatusFilterChange={noop}
          onUserFilterChange={noop}
          onDecision={noop}
          onOpenEditRequest={noop}
          onAddComment={noop}
          onEditComment={noop}
          onDeleteComment={noop}
          onOpenProofImage={noop}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
    {
      name: 'FocusTimerScreen',
      element: (
        <FocusTimerScreen
          scopeKey={SCOPE}
          status="ready"
          locale={locale}
          canManage
          snapshot={{
            phase: 'focus',
            isPaused: false,
            remainingLabel: '18:45',
            focusMinutes: 25,
            shortBreakMinutes: 5,
            cycleCurrent: 2,
            cycleTotal: 4,
            sessionTitle: 'Draft Q1 roadmap',
            linkedTaskName: 'Mobile release checklist',
            breakTimeLabel: '5m',
            hasConflictRunning: false,
            hasConflictPaused: false,
          }}
          onStartFocus={noop}
          onPause={noop}
          onResume={noop}
          onSkip={noop}
          onStop={noop}
          onOpenSettings={noop}
          onBack={noop}
          onRetry={noop}
        />
      ),
    },
  ];
}
