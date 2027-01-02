import React from 'react';
import {
  type RefreshControlProps,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Button,
  Card,
  IconButton,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  SkeletonRows,
  Text,
  TextField,
  useSubmitLock,
  useTheme,
  type IconName,
  type ScreenStatus,
  type SorbetHueName,
} from '../../ui';
import { HomeCards, type HomeContent } from './HomeCards';

export interface RecentChatItem {
  id: string;
  title?: string | null;
  relativeTimeLabel?: string;
}

export interface DashboardScreenProps {
  status: ScreenStatus;
  home?: HomeContent;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  hourOfDay: number;
  /** Optional precomputed greeting from dashboard logic. */
  greeting?: string;
  firstName?: string | null;
  dateLabel: string;
  /** The assistant's parts show only with what they need to work. */
  promptValue?: string;
  onPromptChange?: (value: string) => void;
  onSubmitPrompt?: (text: string) => void | Promise<void>;
  onQuickAction?: (prompt: string) => void | Promise<void>;
  onActionError?: (error: unknown) => void;
  recentChats?: readonly RecentChatItem[] | null;
  recentChatsFailed?: boolean;
  onRetryRecentChats?: () => void;
  onOpenChat?: (chat: RecentChatItem) => void;
  onOpenTimeline?: () => void;
  onSelectWorkspace?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
  /** What the person has to know before anything else. */
  notice?: React.ReactNode;
  /** Pull to refresh. */
  refreshControl?: React.ReactElement<RefreshControlProps>;
}

function greetingFor(
  hour: number,
  firstName: string | null | undefined,
  locale: Locale
): string {
  const m = getMessages(locale);
  const name = firstName?.trim();
  if (hour < 12) {
    return name
      ? formatMessage(m.homeGreetingMorningNamed, { name })
      : m.homeGreetingMorning;
  }
  if (hour < 18) {
    return name
      ? formatMessage(m.homeGreetingAfternoonNamed, { name })
      : m.homeGreetingAfternoon;
  }
  return name
    ? formatMessage(m.homeGreetingEveningNamed, { name })
    : m.homeGreetingEvening;
}

export function DashboardScreen({
  status,
  home,
  offline = false,
  errorBanner,
  locale = 'en',
  hourOfDay,
  greeting,
  firstName,
  dateLabel,
  promptValue = '',
  onPromptChange,
  onSubmitPrompt,
  onQuickAction,
  onActionError,
  recentChats = null,
  recentChatsFailed = false,
  onRetryRecentChats,
  onOpenChat,
  onOpenTimeline,
  onSelectWorkspace,
  onBack,
  onRetry,
  errorDescription,
  notice,
  refreshControl,
}: DashboardScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const submitLock = useSubmitLock({ onError: onActionError });

  const quickActions: readonly {
    id: string;
    label: string;
    prompt: string;
    icon: IconName;
    tone: SorbetHueName;
  }[] = [
    {
      id: 'calendar',
      label: m.assistantQuickLabelCalendar,
      prompt: m.assistantQuickPromptCalendar,
      icon: 'calendar-outline',
      tone: 'blue',
    },
    {
      id: 'tasks',
      label: m.assistantQuickLabelTasks,
      prompt: m.assistantQuickPromptTasks,
      icon: 'checkbox-outline',
      tone: 'green',
    },
    {
      id: 'focus',
      label: m.assistantQuickLabelFocus,
      prompt: m.assistantQuickPromptFocus,
      icon: 'timer-outline',
      tone: 'purple',
    },
    {
      id: 'expense',
      label: m.assistantQuickLabelExpense,
      prompt: m.assistantQuickPromptExpense,
      icon: 'wallet-outline',
      tone: 'orange',
    },
  ];

  const trimmedPrompt = promptValue.trim();
  const handleSubmit = () => {
    if (!onSubmitPrompt || !trimmedPrompt || submitLock.isLocked) return;
    submitLock.run(() => onSubmitPrompt(trimmedPrompt));
  };

  const welcome = greeting ?? greetingFor(hourOfDay, firstName, locale);
  const compactHeader = home && status === 'ready';
  return (
    <Screen
      wrapHeader={compactHeader}
      title={compactHeader ? welcome : m.navHome}
      subtitle={compactHeader ? dateLabel : undefined}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        onOpenTimeline ? (
          <IconButton
            testID="home-timeline"
            icon="time-outline"
            accessibilityLabel={m.profileTimelineTitle}
            onPress={onOpenTimeline}
          />
        ) : undefined
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={recentChats !== null && recentChats.length > 0}
        errorBanner={errorBanner}
        emptyIcon="layers-outline"
        onRetry={onRetry}
        onEmptyAction={onSelectWorkspace}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.workspaceSelectEmpty,
          emptyActionLabel: m.workspaceSelectTitle,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {notice}
        <ScrollView
          refreshControl={refreshControl}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['5'],
          }}
        >
          {compactHeader ? null : (
            <View style={{ gap: theme.space['1'] }}>
              <Text
                variant="title"
                accessibilityRole="header"
                numberOfLines={2}
              >
                {welcome}
              </Text>
              <Text variant="body-sm" tone="muted">
                {dateLabel}
              </Text>
            </View>
          )}
          {home ? (
            <HomeCards
              key={home.preferences.scope}
              home={home}
              locale={locale}
            />
          ) : null}

          {onPromptChange && onSubmitPrompt ? (
            <View style={[styles.promptRow, { gap: theme.space['2'] }]}>
              <View style={styles.flex}>
                <TextField
                  testID="home-mira-prompt"
                  value={promptValue}
                  onChangeText={onPromptChange}
                  placeholder={m.assistantAskPlaceholder}
                  returnKeyType="send"
                  onSubmitEditing={handleSubmit}
                />
              </View>
              <IconButton
                testID="home-mira-send"
                icon="arrow-up"
                variant="primary"
                accessibilityLabel={m.assistantSendAction}
                disabled={trimmedPrompt.length === 0 || submitLock.isLocked}
                onPress={handleSubmit}
              />
            </View>
          ) : null}

          {onQuickAction ? (
            <View style={[styles.quickGrid, { gap: theme.space['2'] }]}>
              {quickActions.map((action) => (
                <Card
                  key={action.id}
                  testID={`home-quick-${action.id}`}
                  disabled={submitLock.isLocked}
                  onPress={() =>
                    submitLock.run(() => onQuickAction(action.prompt))
                  }
                  accessibilityLabel={action.label}
                  style={[styles.quickCard, { gap: theme.space['1.5'] }]}
                >
                  <Text variant="ui-sm" tone={action.tone}>
                    {action.label}
                  </Text>
                </Card>
              ))}
            </View>
          ) : null}

          {onOpenChat ? (
            <Section title={m.assistantHistoryTitle}>
              {recentChatsFailed ? (
                <View
                  style={[
                    styles.recentError,
                    { padding: theme.space['4'], gap: theme.space['3'] },
                  ]}
                >
                  <Text variant="body-sm" tone="muted" style={styles.flex}>
                    {m.homeSectionLoadFailed}
                  </Text>
                  {onRetryRecentChats ? (
                    <Button
                      label={m.commonRetry}
                      size="sm"
                      variant="ghost"
                      onPress={onRetryRecentChats}
                    />
                  ) : null}
                </View>
              ) : recentChats === null ? (
                <View style={{ padding: theme.space['3'] }}>
                  <SkeletonRows count={3} loadingLabel={m.commonLoading} />
                </View>
              ) : recentChats.length === 0 ? (
                <View style={{ padding: theme.space['4'] }}>
                  <Text variant="body-sm" tone="muted">
                    {m.assistantHistoryEmpty}
                  </Text>
                </View>
              ) : (
                recentChats
                  .slice(0, 5)
                  .map((chat, idx, arr) => (
                    <ListRow
                      key={chat.id}
                      testID={`home-recent-${chat.id}`}
                      title={chat.title?.trim() || m.assistantUntitledChat}
                      value={chat.relativeTimeLabel}
                      leadingIcon="chatbubble-outline"
                      divider={idx < arr.length - 1}
                      onPress={() => onOpenChat(chat)}
                    />
                  ))
              )}
            </Section>
          ) : null}
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  promptRow: { flexDirection: 'row', alignItems: 'center' },
  quickGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  quickCard: { width: '48%' },
  recentError: { flexDirection: 'row', alignItems: 'center' },
});
