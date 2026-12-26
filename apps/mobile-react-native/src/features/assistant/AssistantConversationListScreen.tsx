import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SectionList, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Dialog,
  EmptyState,
  IconButton,
  ListRow,
  matchesSearchQuery,
  Screen,
  ScreenStateGate,
  SearchField,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type {
  AssistantConversationGroup,
  AssistantConversationSummary,
} from './types';

export interface AssistantConversationListScreenProps {
  /** Account + workspace key; changing it clears search, open dialogs, and ignores late answers. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  conversations: readonly AssistantConversationSummary[];
  canManage?: boolean;
  onSelectConversation: (conversation: AssistantConversationSummary) => void;
  onNewConversation?: () => void;
  onArchiveConversation?: (conversationId: string) => void | Promise<void>;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

interface ConversationSection {
  key: AssistantConversationGroup;
  title: string;
  data: readonly AssistantConversationSummary[];
}

const GROUP_ORDER: readonly AssistantConversationGroup[] = [
  'today',
  'thisWeek',
  'earlier',
];

export function AssistantConversationListScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  conversations,
  canManage = true,
  onSelectConversation,
  onNewConversation,
  onArchiveConversation,
  onBack,
  onRetry,
  errorDescription,
}: AssistantConversationListScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const [searchQuery, setSearchQuery] = useState('');
  const [archiving, setArchiving] =
    useState<AssistantConversationSummary | null>(null);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const epochRef = useRef(0);

  const archiveLock = useSubmitLock();

  useEffect(() => {
    epochRef.current += 1;
    setSearchQuery('');
    setArchiving(null);
    setArchiveError(null);
  }, [scopeKey]);

  useEffect(() => {
    if (status === 'no-permission') {
      setArchiving(null);
      setArchiveError(null);
    }
  }, [status]);

  const filtered = useMemo(() => {
    if (searchQuery.trim().length === 0) return conversations;
    return conversations.filter((item) =>
      matchesSearchQuery(`${item.title} ${item.preview ?? ''}`, searchQuery)
    );
  }, [conversations, searchQuery]);

  const sections = useMemo<readonly ConversationSection[]>(() => {
    const titles: Record<AssistantConversationGroup, string> = {
      today: m.calendarToday,
      thisWeek: m.assistantConversationsThisWeek,
      earlier: m.assistantConversationsEarlier,
    };
    const out: ConversationSection[] = [];
    for (const group of GROUP_ORDER) {
      const items = filtered.filter((item) => item.group === group);
      if (items.length > 0) {
        out.push({ key: group, title: titles[group], data: items });
      }
    }
    return out;
  }, [filtered, m]);

  const canCreate =
    !isNoPermission && canManage && !offline && Boolean(onNewConversation);

  return (
    <Screen
      title={m.assistantConversationsTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        canCreate && onNewConversation ? (
          <IconButton
            testID="assistant-conversations-new"
            icon="add"
            variant="primary"
            disabled={status === 'loading'}
            accessibilityLabel={m.assistantNewConversation}
            onPress={onNewConversation}
          />
        ) : null
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={conversations.length > 0}
        errorBanner={errorBanner}
        emptyIcon="chatbubbles-outline"
        onRetry={onRetry}
        onEmptyAction={canCreate ? onNewConversation : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.assistantHistoryEmpty,
          emptyActionLabel: canCreate ? m.assistantNewConversation : undefined,
          errorTitle: m.assistantConversationsLoadFailed,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.assistantNotAvailableOffline,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <SectionList<AssistantConversationSummary, ConversationSection>
          sections={sections}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['3'],
            gap: theme.space['2'],
          }}
          ListHeaderComponent={
            <View
              style={{ gap: theme.space['2'], marginBottom: theme.space['2'] }}
            >
              <SearchField
                testID="assistant-conversations-search"
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder={m.chatSearch}
                clearLabel={m.commonClearSearch}
              />
            </View>
          }
          ListEmptyComponent={
            <EmptyState
              icon="chatbubbles-outline"
              title={
                searchQuery.trim().length > 0
                  ? m.chatNoSearchResults
                  : m.assistantHistoryEmpty
              }
              actionLabel={
                searchQuery.trim().length === 0 && canCreate
                  ? m.assistantNewConversation
                  : undefined
              }
              onAction={
                searchQuery.trim().length === 0 && canCreate
                  ? onNewConversation
                  : undefined
              }
            />
          }
          renderSectionHeader={({ section }) => (
            <View
              testID={`assistant-conv-group-${section.key}`}
              style={{
                paddingTop: theme.space['2'],
                paddingBottom: theme.space['1'],
              }}
            >
              <Text variant="label" tone="muted">
                {section.title}
              </Text>
            </View>
          )}
          renderItem={({ item, index, section }) => {
            const allowArchive =
              canManage &&
              !offline &&
              !item.isActive &&
              item.canArchive !== false &&
              Boolean(onArchiveConversation);
            return (
              <ListRow
                testID={`assistant-conv-row-${item.id}`}
                title={item.title || m.assistantUntitledChat}
                subtitle={
                  item.preview
                    ? `${item.preview} · ${item.updatedAtLabel}`
                    : item.updatedAtLabel
                }
                leadingIcon="chatbubble-ellipses-outline"
                leadingTone={item.isActive ? 'default' : 'blue'}
                selected={Boolean(item.isActive)}
                divider={index < section.data.length - 1}
                trailing={
                  <View style={[styles.trailing, { gap: theme.space['1'] }]}>
                    {item.isActive ? (
                      <Badge label={m.assistantActiveLabel} tone="primary" />
                    ) : null}
                    {allowArchive ? (
                      <Button
                        testID={`assistant-conv-archive-${item.id}`}
                        label={m.assistantArchiveConversation}
                        size="sm"
                        variant="ghost"
                        disabled={archiveLock.isLocked}
                        onPress={() => {
                          setArchiveError(null);
                          setArchiving(item);
                        }}
                      />
                    ) : null}
                  </View>
                }
                onPress={() => onSelectConversation(item)}
              />
            );
          }}
        />
      </ScreenStateGate>

      <Dialog
        visible={!isNoPermission && archiving !== null}
        title={m.assistantArchiveConversationTitle}
        description={m.assistantArchiveConversationDescription}
        confirmLabel={m.assistantArchiveConversation}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={archiveLock.isLocked}
        onConfirm={() => {
          if (
            isNoPermission ||
            offline ||
            !archiving ||
            !onArchiveConversation
          ) {
            return;
          }
          const id = archiving.id;
          const capturedEpoch = epochRef.current;
          setArchiveError(null);
          archiveLock.run(async () => {
            try {
              await onArchiveConversation(id);
              if (epochRef.current !== capturedEpoch) return;
              setArchiving(null);
            } catch {
              if (epochRef.current !== capturedEpoch) return;
              setArchiveError(m.assistantArchiveConversationFailed);
            }
          });
        }}
        onCancel={() => {
          if (!archiveLock.isLocked) {
            setArchiving(null);
            setArchiveError(null);
          }
        }}
        testID="assistant-conv-archive-dialog"
      >
        {archiveError ? (
          <Banner
            testID="assistant-conv-archive-error"
            title={archiveError}
            tone="error"
          />
        ) : null}
      </Dialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  trailing: { flexDirection: 'row', alignItems: 'center' },
});
