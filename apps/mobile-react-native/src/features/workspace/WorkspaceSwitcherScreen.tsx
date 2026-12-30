import React, { useMemo } from 'react';
import { SectionList, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Badge,
  Banner,
  EmptyState,
  IconButton,
  ListRow,
  matchesSearchQuery,
  normalizeSearchText,
  Screen,
  ScreenStateGate,
  SearchField,
  Section,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';

export type WorkspaceKind = 'personal' | 'system' | 'team';

export interface WorkspaceItem {
  id: string;
  name: string;
  kind: WorkspaceKind;
  avatarUrl?: string | null;
  /** Optional precomputed initials from workspace logic. */
  initials?: string;
  tierLabel?: string;
  isDefault?: boolean;
}

export interface WorkspaceLimits {
  currentCount: number;
  limit: number;
  canCreate: boolean;
}

export interface WorkspaceSwitcherScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  workspaces: readonly WorkspaceItem[];
  currentWorkspaceId: string | null;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  limits?: WorkspaceLimits | null;
  allHidden?: boolean;
  onSelectWorkspace: (workspace: WorkspaceItem) => void;
  onCreateWorkspace?: () => void;
  onManageWorkspaces?: () => void;
  onOpenHiddenWorkspaces?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

interface WorkspaceSection {
  id: WorkspaceKind;
  title: string;
  data: readonly WorkspaceItem[];
}

export function WorkspaceSwitcherScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  workspaces,
  currentWorkspaceId,
  searchQuery,
  onSearchQueryChange,
  limits,
  allHidden = false,
  onSelectWorkspace,
  onCreateWorkspace,
  onManageWorkspaces,
  onOpenHiddenWorkspaces,
  onBack,
  onRetry,
  errorDescription,
}: WorkspaceSwitcherScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const normalizedQuery = normalizeSearchText(searchQuery);
  const sections = useMemo<readonly WorkspaceSection[]>(() => {
    const filtered = normalizedQuery
      ? workspaces.filter((w) =>
          matchesSearchQuery([w.name, w.tierLabel], searchQuery)
        )
      : workspaces;

    const groups: WorkspaceSection[] = [
      {
        id: 'personal',
        title: m.workspacePersonalSection,
        data: filtered.filter((w) => w.kind === 'personal'),
      },
      {
        id: 'system',
        title: m.workspaceSystemSection,
        data: filtered.filter((w) => w.kind === 'system'),
      },
      {
        id: 'team',
        title: m.workspaceTeamSection,
        data: filtered.filter((w) => w.kind === 'team'),
      },
    ];

    return groups.filter((g) => g.data.length > 0);
  }, [workspaces, normalizedQuery, searchQuery, m]);

  const canCreate = limits ? limits.canCreate : true;

  return (
    <Screen
      title={m.workspaceSelectTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        onCreateWorkspace ? (
          <IconButton
            testID="workspace-create-header"
            icon="add"
            accessibilityLabel={m.workspaceCreateSubmit}
            disabled={!canCreate}
            onPress={onCreateWorkspace}
          />
        ) : undefined
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={workspaces.length > 0}
        errorBanner={errorBanner}
        emptyIcon="business-outline"
        onRetry={onRetry}
        onEmptyAction={canCreate ? onCreateWorkspace : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.workspaceSelectEmpty,
          emptyDescription: m.workspaceCreatePrompt,
          emptyActionLabel: m.workspaceCreateSubmit,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <SectionList<WorkspaceItem, WorkspaceSection>
          sections={sections}
          keyExtractor={(item) => item.id}
          stickySectionHeadersEnabled={false}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['2'],
          }}
          ListHeaderComponent={
            <View
              style={{ gap: theme.space['3'], marginBottom: theme.space['2'] }}
            >
              <SearchField
                testID="workspace-search"
                value={searchQuery}
                onChangeText={onSearchQueryChange}
                placeholder={m.workspacePickerSearchHint}
                clearLabel={m.commonClearSearch}
              />
              {limits && limits.limit > 0 ? (
                <Banner
                  tone={
                    limits.currentCount >= limits.limit ? 'warning' : 'info'
                  }
                  title={formatMessage(m.workspaceCreateLimitInfo, {
                    current: limits.currentCount,
                    limit: limits.limit,
                  })}
                />
              ) : null}
            </View>
          }
          ListEmptyComponent={
            normalizedQuery ? (
              <EmptyState
                icon="search-outline"
                title={m.commonNoSearchResults}
                description={m.workspacePickerNoResultsMessage}
                actionLabel={m.commonClearSearch}
                onAction={() => onSearchQueryChange('')}
              />
            ) : allHidden ? (
              <EmptyState
                icon="eye-off-outline"
                title={m.workspaceAllHidden}
                actionLabel={
                  onOpenHiddenWorkspaces ? m.workspaceHiddenTitle : undefined
                }
                onAction={onOpenHiddenWorkspaces}
              />
            ) : (
              <EmptyState
                icon="business-outline"
                title={m.workspaceSelectEmpty}
                description={m.workspacePickerEmptyMessage}
                actionLabel={
                  onCreateWorkspace && canCreate
                    ? m.workspaceCreateSubmit
                    : undefined
                }
                onAction={onCreateWorkspace}
              />
            )
          }
          renderSectionHeader={({ section }) => (
            <View
              style={{
                paddingTop: theme.space['3'],
                paddingBottom: theme.space['1'],
              }}
            >
              <Text variant="label" tone="muted" accessibilityRole="header">
                {section.title}
              </Text>
            </View>
          )}
          renderItem={({ item, index, section }) => {
            const isCurrent = item.id === currentWorkspaceId;
            const isFirst = index === 0;
            const isLast = index === section.data.length - 1;
            return (
              <View
                style={[
                  styles.rowFrame,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border,
                    borderTopLeftRadius: isFirst ? theme.radius.lg : 0,
                    borderTopRightRadius: isFirst ? theme.radius.lg : 0,
                    borderBottomLeftRadius: isLast ? theme.radius.lg : 0,
                    borderBottomRightRadius: isLast ? theme.radius.lg : 0,
                    borderTopWidth: isFirst ? 1 : 0,
                    borderBottomWidth: isLast ? 1 : 0,
                  },
                ]}
              >
                <ListRow
                  testID={`workspace-row-${item.id}`}
                  title={item.name}
                  subtitle={item.tierLabel}
                  leading={
                    <Avatar
                      name={item.name}
                      uri={item.avatarUrl}
                      initials={item.initials}
                    />
                  }
                  selected={isCurrent}
                  divider={!isLast}
                  trailing={
                    <View
                      style={[styles.trailing, { gap: theme.space['1.5'] }]}
                    >
                      {item.isDefault ? (
                        <Badge label={m.workspaceDefaultBadge} tone="teal" />
                      ) : null}
                      {isCurrent ? (
                        <Ionicons
                          name="checkmark-circle"
                          size={20}
                          color={theme.colors.primary}
                          accessible={false}
                          importantForAccessibility="no"
                        />
                      ) : null}
                    </View>
                  }
                  onPress={() => onSelectWorkspace(item)}
                />
              </View>
            );
          }}
          ListFooterComponent={
            onCreateWorkspace || onManageWorkspaces ? (
              <View style={{ marginTop: theme.space['4'] }}>
                <Section>
                  {onCreateWorkspace ? (
                    <ListRow
                      testID="workspace-create-row"
                      title={m.workspaceCreateSubmit}
                      subtitle={
                        !canCreate ? m.workspaceCreateLimitReached : undefined
                      }
                      leadingIcon="add-outline"
                      disabled={!canCreate}
                      divider={Boolean(onManageWorkspaces)}
                      onPress={onCreateWorkspace}
                    />
                  ) : null}
                  {onManageWorkspaces ? (
                    <ListRow
                      testID="workspace-manage-row"
                      title={m.workspaceManageTitle}
                      leadingIcon="settings-outline"
                      showChevron
                      onPress={onManageWorkspaces}
                    />
                  ) : null}
                </Section>
              </View>
            ) : null
          }
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  rowFrame: {
    borderLeftWidth: 1,
    borderRightWidth: 1,
    overflow: 'hidden',
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
