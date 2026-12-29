import React from 'react';
import { View } from 'react-native';
import { AppVersionGateScreen } from '../features/app_version/AppVersionGateScreen';
import { AssistantConversationListScreen } from '../features/assistant/AssistantConversationListScreen';
import { AssistantConversationScreen } from '../features/assistant/AssistantConversationScreen';
import { AssistantLiveCallScreen } from '../features/assistant/AssistantLiveCallScreen';
import type { AssistantLiveMediaLifecycle } from '../features/assistant/useLiveCallMediaLifecycle';
import { AssistantSettingsScreen } from '../features/assistant/AssistantSettingsScreen';
import { CalendarMonthScreen } from '../features/calendar/CalendarMonthScreen';
import { CalendarMultiDayScreen } from '../features/calendar/CalendarMultiDayScreen';
import { createStandardDayHours } from '../features/calendar/scheduleLayout';
import type {
  CalendarAllDayEntry,
  CalendarDayColumn,
  CalendarEventItem,
  CalendarMonthDay,
} from '../features/calendar/types';
import {
  buildCalendarYearMonths,
  CalendarYearScreen,
} from '../features/calendar/CalendarYearScreen';
import { ChatSearchScreen } from '../features/chat/ChatSearchScreen';
import type { ChatSearchResponse } from '../features/chat/findTypes';
import { ClassesTodayScreen } from '../features/classes/ClassesTodayScreen';
import type { Locale } from '../l10n';
import type { ScreenEntry } from './screenEntry';

const noop = () => undefined;
const noopAsync = async (): Promise<void> => undefined;
const emptyChatSearch = async (): Promise<ChatSearchResponse> => ({
  conversations: [],
  messages: [],
});

const FIXED_NOW_MS = Date.UTC(2026, 11, 26, 9, 30, 0);
const FIXED_CALL_START_MS = Date.UTC(2026, 11, 26, 9, 25, 0);
const fixedClock = (): number => FIXED_NOW_MS;

const idleLiveMediaLifecycle: AssistantLiveMediaLifecycle = {
  actionError: null,
  isMicrophonePending: false,
  isCameraPending: false,
  isScreenPending: false,
  canMicrophone: true,
  canCamera: true,
  canStartScreenShare: true,
  canStopScreenShare: true,
  canCallAgain: true,
  handleMicrophonePress: noopAsync,
  handleCameraPress: noopAsync,
  handleStartScreenShare: noopAsync,
  handleStopScreenShare: noop,
  handleEndCall: noopAsync,
  handleCallAgain: noopAsync,
};

const sampleCalendarEvents: readonly CalendarEventItem[] = [
  {
    id: 'cal-1',
    title: 'Design review',
    dateLabel: 'Dec 26, 2026',
    timeRangeLabel: '09:00 - 10:00',
    durationLabel: '1h',
    tone: 'blue',
    location: 'Room 2B',
  },
  {
    id: 'cal-2',
    title: 'Sprint check-in',
    dateLabel: 'Dec 26, 2026',
    timeRangeLabel: '14:00 - 14:45',
    durationLabel: '45m',
    tone: 'green',
  },
];

const sampleAllDayEntries: readonly CalendarAllDayEntry[] = [
  {
    event: {
      id: 'cal-ad-1',
      title: 'Winter release freeze',
      dateLabel: 'Dec 26, 2026',
      timeRangeLabel: 'All day',
      isAllDay: true,
      tone: 'teal',
    },
    startDayIndex: 0,
    endDayIndex: 1,
  },
];

function buildSampleDecember2026MonthDays(): readonly CalendarMonthDay[] {
  const startUtc = Date.UTC(2026, 10, 30);
  return Array.from({ length: 42 }, (_, idx) => {
    const date = new Date(startUtc + idx * 86_400_000);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    const day = date.getUTCDate();
    const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const monthName = month === 11 ? 'Nov' : month === 12 ? 'Dec' : 'Jan';
    const isToday = dateKey === '2026-12-26';
    const events: readonly CalendarEventItem[] = isToday
      ? sampleCalendarEvents
      : dateKey === '2026-12-28'
        ? [
            {
              id: 'cal-3',
              title: 'Architecture sync',
              dateLabel: 'Dec 28, 2026',
              timeRangeLabel: '11:00 - 12:00',
              durationLabel: '1h',
              tone: 'purple',
            },
          ]
        : [];
    return {
      dateKey,
      dayNumber: String(day),
      fullDateLabel: `${monthName} ${day}, ${year}`,
      isInFocusedMonth: month === 12,
      isToday,
      isSelected: isToday,
      events,
    };
  });
}

const standardDayHours = createStandardDayHours();

function buildSampleMultiDayColumns(
  count: 3 | 7
): readonly CalendarDayColumn[] {
  const startDay = count === 3 ? 26 : 21;
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return Array.from({ length: count }, (_, idx) => {
    const day = startDay + idx;
    const isToday = day === 26;
    return {
      dateKey: `2026-12-${String(day).padStart(2, '0')}`,
      weekdayLabel: weekdays[(count === 3 ? 5 + idx : idx) % 7] ?? 'Sat',
      dayNumber: String(day),
      fullDateLabel: `Dec ${day}, 2026`,
      isToday,
      isSelected: isToday,
      hours: standardDayHours,
      currentMinutes: isToday ? 570 : null,
      timedEvents: isToday
        ? [
            {
              id: 'td-1',
              title: 'Design review',
              dateLabel: 'Dec 26, 2026',
              timeRangeLabel: '09:00 - 10:00',
              durationLabel: '1h',
              tone: 'blue',
              startMinutes: 540,
              endMinutes: 600,
            },
            {
              id: 'td-2',
              title: 'Sprint check-in',
              dateLabel: 'Dec 26, 2026',
              timeRangeLabel: '14:00 - 14:45',
              durationLabel: '45m',
              tone: 'green',
              startMinutes: 840,
              endMinutes: 885,
            },
          ]
        : day === 27
          ? [
              {
                id: 'td-3',
                title: 'Release retrospective',
                dateLabel: 'Dec 27, 2026',
                timeRangeLabel: '10:30 - 11:30',
                durationLabel: '1h',
                tone: 'purple',
                startMinutes: 630,
                endMinutes: 690,
              },
            ]
          : [],
    };
  });
}

const sampleMonthDays = buildSampleDecember2026MonthDays();
const sampleThreeDayColumns = buildSampleMultiDayColumns(3);
const sampleWeekColumns = buildSampleMultiDayColumns(7);

export function buildScreensA1(locale: Locale): readonly ScreenEntry[] {
  return [
    {
      name: 'AppVersionGateScreen',
      element: (
        <AppVersionGateScreen
          gateStatus="update-required"
          hasCompletedInitialCheck
          shouldShowRecommendedPrompt={false}
          versionCheck={{
            platform: 'ios',
            currentVersion: '1.2.0',
            effectiveVersion: '1.4.0',
            minimumVersion: '1.3.0',
            storeUrl: 'https://example.com/app',
            status: 'update-required',
          }}
          locale={locale}
          onOpenStore={noop}
          onDismissRecommended={noop}
        >
          <View />
        </AppVersionGateScreen>
      ),
    },
    {
      name: 'AssistantConversationListScreen',
      element: (
        <AssistantConversationListScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          conversations={[
            {
              id: 'ac-1',
              title: 'Sprint planning notes',
              preview: 'Drafted milestones for Q1',
              updatedAtLabel: '09:20',
              group: 'today',
              isActive: true,
              canArchive: false,
            },
            {
              id: 'ac-2',
              title: 'Release checklist',
              preview: 'Verified staging steps',
              updatedAtLabel: 'Dec 24',
              group: 'thisWeek',
              canArchive: true,
            },
            {
              id: 'ac-3',
              title: 'Design critique',
              preview: 'Summarized typography feedback',
              updatedAtLabel: 'Dec 10',
              group: 'earlier',
              canArchive: true,
            },
          ]}
          canManage
          onSelectConversation={noop}
          onNewConversation={noop}
          onArchiveConversation={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'AssistantConversationScreen',
      element: (
        <AssistantConversationScreen
          scopeKey="u-1:ws-1"
          conversationId="ac-1"
          status="ready"
          locale={locale}
          assistantName="Mira"
          messages={[
            {
              id: 'am-1',
              role: 'user',
              content: 'Summarize this week priorities.',
              status: 'sent',
              createdAtLabel: '09:15',
            },
            {
              id: 'am-2',
              role: 'assistant',
              content:
                'Three tasks are due before Friday: onboarding review, calendar sync, and invoice export.',
              status: 'sent',
              createdAtLabel: '09:16',
              canReport: true,
              toolSteps: [
                {
                  id: 'ts-1',
                  label: 'Tasks lookup',
                  status: 'done',
                  summary: 'Found 3 due items',
                  resultCount: 3,
                },
              ],
            },
          ]}
          starterPrompts={[
            {
              id: 'sp-1',
              title: 'Daily brief',
              caption: 'Review schedule and due tasks',
              prompt: 'Give me my daily brief.',
            },
          ]}
          models={[
            {
              id: 'model-1',
              label: 'Mira Fast',
              provider: 'Tuturuuu',
              isFavorite: true,
            },
            { id: 'model-2', label: 'Mira Deep', provider: 'Tuturuuu' },
          ]}
          defaultModelId="model-1"
          canManage
          onSendMessage={noop}
          onNewConversation={noop}
          onOpenConversations={noop}
          onOpenSettings={noop}
          onCopyMessage={noop}
          onReportMessage={noop}
          onOpenToolUrl={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'AssistantLiveCallScreen',
      element: (
        <AssistantLiveCallScreen
          scopeKey="u-1:ws-1"
          conversationId="ac-live-1"
          mediaLifecycle={idleLiveMediaLifecycle}
          screenStatus="ready"
          locale={locale}
          platform="ios"
          assistantName="Mira"
          connectionStatus="connected"
          callStartedAt={FIXED_CALL_START_MS}
          clock={fixedClock}
          isMicrophoneActive
          isCameraActive={false}
          isScreenSharing={false}
          screenSharingSupported
          isAssistantSpeaking
          microphonePermission="granted"
          cameraPermission="granted"
          completedTurns={[
            {
              id: 'lt-1',
              userTranscript: 'What is next on my calendar?',
              assistantTranscript: 'Design review starts at 10:00.',
            },
          ]}
          initialCaptionsOpen
          insightCards={[
            {
              id: 'ic-1',
              title: 'Next meeting',
              body: 'Design review at 10:00 with Minh and Linh.',
            },
          ]}
          infoUiState={{
            kind: 'live',
            tone: 'positive',
            workspaceTier: 'PRO',
            activeTier: 'PRO',
            creditSource: 'workspace',
            isEligible: true,
            isVisibleLiveSession: true,
          }}
          modelLabel="Mira Live"
          onOpenKeyboard={noop}
          onMinimize={noop}
          onClose={noop}
          onOpenSettings={noop}
          onOpenUrl={noop}
        />
      ),
    },
    {
      name: 'AssistantSettingsScreen',
      element: (
        <AssistantSettingsScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          soul={{
            name: 'Mira',
            tone: 'balanced',
            verbosity: 'concise',
            personality: 'Helpful and direct project partner.',
            boundaries: 'Ask before sending external messages.',
          }}
          memoryEnabled
          memories={[
            {
              id: 'mem-1',
              value: 'Prefers concise bullet summaries.',
              revision: 1,
              updatedAtLabel: 'Dec 20, 2026',
            },
            {
              id: 'mem-2',
              value: 'Works in Asia/Ho_Chi_Minh timezone.',
              revision: 2,
              updatedAtLabel: 'Dec 22, 2026',
            },
          ]}
          keepLiveWhileBrowsing
          localModels={[
            {
              id: 'lm-1',
              name: 'Mira Compact',
              sizeLabel: '1.8 GB',
              installed: true,
              selected: true,
            },
            {
              id: 'lm-2',
              name: 'Mira Standard',
              sizeLabel: '3.4 GB',
              installed: false,
              selected: false,
            },
          ]}
          canManage
          onSaveSoul={noop}
          onToggleMemoryEnabled={noop}
          onSaveMemory={noop}
          onDeleteMemory={noop}
          onExportMemories={noop}
          onToggleKeepLive={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'CalendarMonthScreen',
      element: (
        <CalendarMonthScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          monthHeading="December 2026"
          weekdayHeaders={['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']}
          days={sampleMonthDays}
          selectedDateKey="2026-12-26"
          canManage
          onViewModeChange={noop}
          onPreviousMonth={noop}
          onNextMonth={noop}
          onPressToday={noop}
          onSelectDay={noop}
          onOpenEvent={noop}
          onCreateEvent={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'CalendarMultiDayScreen',
      element: (
        <CalendarMultiDayScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          mode="threeDays"
          rangeHeading="Dec 26 – Dec 28, 2026"
          days={sampleThreeDayColumns}
          allDayEntries={sampleAllDayEntries}
          canManage
          onViewModeChange={noop}
          onPreviousRange={noop}
          onNextRange={noop}
          onPressToday={noop}
          onSelectDay={noop}
          onOpenEvent={noop}
          onCreateAtSlot={noop}
          onCreateEvent={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'CalendarMultiDayScreen (week)',
      element: (
        <CalendarMultiDayScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          mode="week"
          rangeHeading="Dec 21 – Dec 27, 2026"
          days={sampleWeekColumns}
          allDayEntries={sampleAllDayEntries}
          canManage
          onViewModeChange={noop}
          onPreviousRange={noop}
          onNextRange={noop}
          onPressToday={noop}
          onSelectDay={noop}
          onOpenEvent={noop}
          onCreateAtSlot={noop}
          onCreateEvent={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'CalendarYearScreen',
      element: (
        <CalendarYearScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          year={2026}
          months={buildCalendarYearMonths({
            year: 2026,
            firstDayOfWeek: 1,
            locale,
            todayDateKey: '2026-12-26',
            selectedDateKey: '2026-12-26',
            eventTonesByDateKey: {
              '2026-12-26': ['blue', 'green'],
              '2026-12-28': ['purple'],
            },
          })}
          canManage
          onViewModeChange={noop}
          onPreviousYear={noop}
          onNextYear={noop}
          onSelectDay={noop}
          onPressToday={noop}
          onCreateEvent={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'ChatSearchScreen',
      element: (
        <ChatSearchScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          query="release"
          onQueryChange={noop}
          conversations={[
            { id: 'ch-1', title: 'Release updates', kind: 'channel' },
            {
              id: 'ch-2',
              title: 'Design team',
              kind: 'group',
              memberNames: ['Minh Tran', 'Linh Nguyen'],
            },
          ]}
          conversationSearchResults={[
            { id: 'ch-1', title: 'Release updates', kind: 'channel' },
          ]}
          messageSearchResults={[
            {
              id: 'cm-1',
              conversationId: 'ch-1',
              conversationTitle: 'Release updates',
              senderId: 'u-2',
              senderName: 'Minh Tran',
              kind: 'user',
              content: 'Mobile release checklist is ready for review.',
              timeLabel: '09:10',
            },
            {
              id: 'cm-2',
              conversationId: 'ch-2',
              conversationTitle: 'Design team',
              senderId: 'u-3',
              senderName: 'Linh Nguyen',
              kind: 'user',
              content: 'Updated release icon assets.',
              attachmentFilenames: ['icons.zip'],
              timeLabel: 'Dec 25',
            },
          ]}
          onSearch={emptyChatSearch}
          onSelectConversation={noop}
          onBack={noop}
        />
      ),
    },
    {
      name: 'ClassesTodayScreen',
      element: (
        <ClassesTodayScreen
          scopeKey="u-1:ws-1"
          status="ready"
          canView
          locale={locale}
          now={new Date(FIXED_NOW_MS)}
          scope="mine"
          scopeSupported
          sessions={[
            {
              id: 'cs-1',
              groupId: 'g-1',
              startsAt: new Date(Date.UTC(2026, 11, 26, 8, 0, 0)),
              endsAt: new Date(Date.UTC(2026, 11, 26, 9, 0, 0)),
              groupName: 'Math 101',
              title: 'Linear equations',
            },
            {
              id: 'cs-2',
              groupId: 'g-2',
              startsAt: new Date(Date.UTC(2026, 11, 26, 9, 0, 0)),
              endsAt: new Date(Date.UTC(2026, 11, 26, 10, 30, 0)),
              groupName: 'Physics Lab',
              title: 'Optics workshop',
            },
            {
              id: 'cs-3',
              groupId: 'g-3',
              startsAt: new Date(Date.UTC(2026, 11, 26, 13, 30, 0)),
              endsAt: new Date(Date.UTC(2026, 11, 26, 15, 0, 0)),
              groupName: 'Design Studio',
              title: 'Critique session',
            },
          ]}
          onScopeChange={noop}
          onRefresh={noop}
          onBack={noop}
        />
      ),
    },
  ];
}
