import React, { useMemo } from 'react';
import { SectionList, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  EmptyState,
  ListRow,
  normalizeSearchText,
  Screen,
  ScreenStateGate,
  SearchField,
  SkeletonRows,
  Text,
  useTheme,
  type IconName,
  type ScreenStatus,
} from '../../ui';

export type PaletteGroupId = 'recent' | 'destinations' | 'apps' | 'actions';
export type PaletteRecordKind = 'task' | 'note';

export interface PaletteCommand {
  id: string;
  label: string;
  group: PaletteGroupId;
  icon: IconName;
  shortcut?: string;
}

export interface PaletteSearchRecord {
  id: string;
  kind: PaletteRecordKind;
  title: string;
  subtitle?: string;
}

export interface CommandPaletteScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  query: string;
  onQueryChange: (query: string) => void;
  commands: readonly PaletteCommand[];
  /** Optional pre-filtered and pre-ranked commands supplied by command-palette logic when `query` is non-empty. */
  matchedCommands?: readonly PaletteCommand[];
  searchResults?: readonly PaletteSearchRecord[];
  searchLoading?: boolean;
  searchUnavailable?: boolean;
  showNotes?: boolean;
  onSelectCommand: (command: PaletteCommand) => void;
  onSelectRecord: (record: PaletteSearchRecord) => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

type PaletteRow =
  | { kind: 'command'; key: string; command: PaletteCommand }
  | { kind: 'record'; key: string; record: PaletteSearchRecord };

interface PaletteSection {
  id: string;
  title: string;
  data: readonly PaletteRow[];
}

function paletteMatchScore(label: string, query: string): number {
  const candidate = normalizeSearchText(label).replace(/\s+/g, ' ');
  const needle = normalizeSearchText(query).replace(/\s+/g, ' ');
  if (needle.length === 0 || candidate.startsWith(needle)) return 3;
  const wordBoundary = /[^a-z0-9]+/g;
  let match: RegExpExecArray | null = wordBoundary.exec(candidate);
  while (match !== null) {
    const start = match.index + match[0].length;
    if (candidate.startsWith(needle, start)) return 2;
    match = wordBoundary.exec(candidate);
  }
  let idx = 0;
  for (let i = 0; i < candidate.length; i += 1) {
    if (candidate[i] === needle[idx]) idx += 1;
    if (idx === needle.length) return 1;
  }
  return 0;
}

export function CommandPaletteScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  query,
  onQueryChange,
  commands,
  matchedCommands,
  searchResults = [],
  searchLoading = false,
  searchUnavailable = false,
  showNotes = true,
  onSelectCommand,
  onSelectRecord,
  onBack,
  onRetry,
  errorDescription,
}: CommandPaletteScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const trimmed = normalizeSearchText(query);

  const sections = useMemo<readonly PaletteSection[]>(() => {
    if (!trimmed) {
      const order: readonly { id: PaletteGroupId; title: string }[] = [
        { id: 'recent', title: m.commandPaletteRecent },
        { id: 'destinations', title: m.commandPaletteDestinations },
        { id: 'apps', title: m.navApps },
        { id: 'actions', title: m.commandPaletteActions },
      ];
      return order
        .map((g) => ({
          id: g.id,
          title: g.title,
          data: commands
            .filter((c) => c.group === g.id)
            .map<PaletteRow>((command) => ({
              kind: 'command',
              key: `${g.id}:${command.id}`,
              command,
            })),
        }))
        .filter((s) => s.data.length > 0);
    }

    const list: PaletteSection[] = [];
    const seen = new Set<string>();
    const uniqueSource = (matchedCommands ?? commands).filter((c) => {
      if (seen.has(c.id)) return false;
      seen.add(c.id);
      return true;
    });

    const matchingCommands = matchedCommands
      ? uniqueSource
      : uniqueSource
          .map((command, index) => ({
            command,
            score: paletteMatchScore(command.label, query),
            index,
          }))
          .filter((entry) => entry.score > 0)
          .sort((a, b) =>
            b.score !== a.score ? b.score - a.score : a.index - b.index
          )
          .map((entry) => entry.command);

    if (matchingCommands.length > 0) {
      list.push({
        id: 'commands',
        title: m.commandPaletteCommands,
        data: matchingCommands.map((command) => ({
          kind: 'command',
          key: `cmd:${command.id}`,
          command,
        })),
      });
    }

    const visibleRecords = searchResults
      .filter((r) => showNotes || r.kind !== 'note')
      .slice(0, 12);
    if (visibleRecords.length > 0) {
      list.push({
        id: 'search-results',
        title: m.commandPaletteSearchResults,
        data: visibleRecords.map((record) => ({
          kind: 'record',
          key: `${record.kind}:${record.id}`,
          record,
        })),
      });
    }

    return list;
  }, [commands, matchedCommands, query, searchResults, showNotes, trimmed, m]);

  return (
    <Screen title={m.commandPaletteTitle} onBack={onBack} backLabel={m.navBack}>
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={commands.length > 0 || searchResults.length > 0}
        errorBanner={errorBanner}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.commandPaletteNoResults,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <SectionList<PaletteRow, PaletteSection>
          sections={sections}
          keyExtractor={(item) => item.key}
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
              style={{ gap: theme.space['2'], marginBottom: theme.space['2'] }}
            >
              <SearchField
                testID="command-palette-search"
                value={query}
                onChangeText={onQueryChange}
                placeholder={m.commandPalettePlaceholder}
                clearLabel={m.commonClearSearch}
              />
              {trimmed && searchUnavailable ? (
                <Banner
                  testID="command-palette-unavailable"
                  tone="warning"
                  title={m.commandPaletteSearchUnavailable}
                />
              ) : null}
              {trimmed && searchLoading ? (
                <SkeletonRows count={2} loadingLabel={m.commonLoading} />
              ) : null}
            </View>
          }
          ListEmptyComponent={
            !searchLoading ? (
              <EmptyState
                icon="search-outline"
                title={m.commandPaletteNoResults}
                actionLabel={trimmed ? m.commonClearSearch : undefined}
                onAction={trimmed ? () => onQueryChange('') : undefined}
              />
            ) : null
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
            const isFirst = index === 0;
            const isLast = index === section.data.length - 1;
            const frameStyle = [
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
            ];

            if (item.kind === 'command') {
              return (
                <View style={frameStyle}>
                  <ListRow
                    testID={`palette-cmd-${item.command.id}`}
                    title={item.command.label}
                    leadingIcon={item.command.icon}
                    trailing={
                      item.command.shortcut ? (
                        <Badge
                          label={item.command.shortcut}
                          tone="neutral"
                          calm
                        />
                      ) : undefined
                    }
                    divider={!isLast}
                    onPress={() => onSelectCommand(item.command)}
                  />
                </View>
              );
            }

            const label =
              item.record.title.trim() ||
              (item.record.kind === 'note'
                ? m.notesUntitled
                : m.commandPaletteUntitledTask);
            return (
              <View style={frameStyle}>
                <ListRow
                  testID={`palette-record-${item.record.id}`}
                  title={label}
                  subtitle={item.record.subtitle}
                  leadingIcon={
                    item.record.kind === 'note'
                      ? 'document-text-outline'
                      : 'checkbox-outline'
                  }
                  divider={!isLast}
                  onPress={() => onSelectRecord(item.record)}
                />
              </View>
            );
          }}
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
});
