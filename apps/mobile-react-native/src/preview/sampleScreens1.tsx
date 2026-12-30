import React from 'react';
import type { Locale } from '../l10n';
import { AppListScreen } from '../features/apps/AppListScreen';
import { BoardDetailScreen } from '../features/boards/BoardDetailScreen';
import { BoardListScreen } from '../features/boards/BoardListScreen';
import { TaskDetailScreen } from '../features/boards/TaskDetailScreen';
import { TaskFormScreen } from '../features/boards/TaskFormScreen';
import { CalendarAgendaScreen } from '../features/calendar/CalendarAgendaScreen';
import { CalendarDayScreen } from '../features/calendar/CalendarDayScreen';
import { EventDetailScreen } from '../features/calendar/EventDetailScreen';
import { EventFormScreen } from '../features/calendar/EventFormScreen';
import { ChatConversationScreen } from '../features/chat/ChatConversationScreen';
import { ChatListScreen } from '../features/chat/ChatListScreen';
import { CommandPaletteScreen } from '../features/command_palette/CommandPaletteScreen';
import { ContactFormScreen } from '../features/contacts/ContactFormScreen';
import { ContactListScreen } from '../features/contacts/ContactListScreen';
import { DashboardScreen } from '../features/dashboard/DashboardScreen';
import type { ScreenEntry } from './screenEntry';

const noop = () => undefined;

export function buildScreensPart1(locale: Locale): readonly ScreenEntry[] {
  return [
    {
      name: 'AppListScreen',
      element: (
        <AppListScreen
          status="ready"
          locale={locale}
          apps={[
            {
              id: 'a-1',
              name: 'Tasks',
              category: 'work',
              icon: 'checkbox-outline',
            },
          ]}
          searchQuery=""
          onSearchQueryChange={noop}
          onSelectApp={noop}
        />
      ),
    },
    {
      name: 'BoardDetailScreen',
      element: (
        <BoardDetailScreen
          status="ready"
          locale={locale}
          boardName="Board"
          lists={[{ id: 'l-1', name: 'To do' }]}
          tasks={[]}
          viewMode="list"
          onViewModeChange={noop}
          searchQuery=""
          onSearchQueryChange={noop}
          onOpenTask={noop}
        />
      ),
    },
    {
      name: 'BoardListScreen',
      element: (
        <BoardListScreen
          status="ready"
          locale={locale}
          boards={[{ id: 'b-1', name: 'Mobile' }]}
          filter="active"
          onFilterChange={noop}
          sort="default"
          onSortChange={noop}
          searchQuery=""
          onSearchQueryChange={noop}
          onOpenBoard={noop}
        />
      ),
    },
    {
      name: 'TaskDetailScreen',
      element: (
        <TaskDetailScreen
          status="ready"
          locale={locale}
          task={{ id: 't-1', listId: 'l-1', title: 'Task', priority: 'normal' }}
          lists={[{ id: 'l-1', name: 'To do' }]}
          onChangeTitle={noop}
          onChangeDescription={noop}
          onChangeList={noop}
          onChangePriority={noop}
          onPressStartDate={noop}
          onPressEndDate={noop}
        />
      ),
    },
    {
      name: 'TaskFormScreen',
      element: (
        <TaskFormScreen
          status="ready"
          locale={locale}
          mode="create"
          values={{
            title: '',
            description: '',
            listId: 'l-1',
            priority: null,
            startDateLabel: null,
            endDateLabel: null,
            assigneeIds: [],
          }}
          lists={[{ id: 'l-1', name: 'To do' }]}
          members={[]}
          onChange={noop}
          onPressStartDate={noop}
          onPressEndDate={noop}
          onSave={noop}
        />
      ),
    },
    {
      name: 'CalendarAgendaScreen',
      element: (
        <CalendarAgendaScreen
          scopeKey="u-1:ws-1"
          status="ready"
          locale={locale}
          days={[]}
          onSelectDay={noop}
          onOpenEvent={noop}
        />
      ),
    },
    {
      name: 'CalendarDayScreen',
      element: (
        <CalendarDayScreen
          status="ready"
          locale={locale}
          dateHeading="Dec 25"
          allDayEvents={[]}
          timedEvents={[]}
          onPreviousDay={noop}
          onNextDay={noop}
          onOpenEvent={noop}
        />
      ),
    },
    {
      name: 'EventDetailScreen',
      element: (
        <EventDetailScreen
          status="ready"
          locale={locale}
          event={{
            id: 'e-1',
            title: 'Standup',
            dateLabel: 'Dec 25',
            timeRangeLabel: '09:00 - 09:30',
          }}
        />
      ),
    },
    {
      name: 'EventFormScreen',
      element: (
        <EventFormScreen
          status="ready"
          locale={locale}
          mode="create"
          values={{
            title: '',
            location: '',
            description: '',
            isAllDay: false,
            startLabel: null,
            endLabel: null,
            tone: 'blue',
            recurrence: 'none',
          }}
          onChange={noop}
          onPressStart={noop}
          onPressEnd={noop}
          onSave={noop}
        />
      ),
    },
    {
      name: 'ChatConversationScreen',
      element: (
        <ChatConversationScreen
          status="ready"
          locale={locale}
          title="Team"
          messages={[
            {
              id: 'm-1',
              senderName: 'An',
              content: 'Hi',
              timeLabel: '09:00',
              mine: false,
              deliveryStatus: 'sent',
            },
          ]}
          onSendMessage={noop}
        />
      ),
    },
    {
      name: 'ChatListScreen',
      element: (
        <ChatListScreen
          status="ready"
          locale={locale}
          searchQuery=""
          onSearchChange={noop}
          conversations={[
            {
              id: 'c-1',
              kind: 'group',
              title: 'General',
              preview: 'Hello',
              timeLabel: '09:00',
              unreadCount: 0,
              pinned: false,
              fromSelf: false,
            },
          ]}
          onSelectConversation={noop}
        />
      ),
    },
    {
      name: 'CommandPaletteScreen',
      element: (
        <CommandPaletteScreen
          status="ready"
          locale={locale}
          query=""
          onQueryChange={noop}
          commands={[]}
          onSelectCommand={noop}
          onSelectRecord={noop}
        />
      ),
    },
    {
      name: 'ContactFormScreen',
      element: (
        <ContactFormScreen status="ready" locale={locale} onSave={noop} />
      ),
    },
    {
      name: 'ContactListScreen',
      element: (
        <ContactListScreen
          status="ready"
          locale={locale}
          activeFilter="people"
          onFilterChange={noop}
          searchQuery=""
          onSearchChange={noop}
          contacts={[
            {
              id: 'ct-1',
              fullName: 'An',
              displayName: 'An',
              isGuest: false,
              archived: false,
            },
          ]}
          onSelectContact={noop}
        />
      ),
    },
    {
      name: 'DashboardScreen',
      element: (
        <DashboardScreen
          status="ready"
          locale={locale}
          hourOfDay={9}
          dateLabel="Dec 25"
          promptValue=""
          onPromptChange={noop}
          onSubmitPrompt={noop}
          onQuickAction={noop}
          recentChats={[]}
          onOpenChat={noop}
        />
      ),
    },
  ];
}
