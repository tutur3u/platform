import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Card,
  Checkbox,
  Section,
  Select,
  SkeletonRows,
  Text,
  useTheme,
  type SelectOption,
} from '../../ui';
import { NoteTaskConversionResults } from './NoteTaskConversionResults';
import type { NoteChecklistLine, NoteTaskLineOutcome } from './partsTypes';

export interface NoteTaskConversionFormProps {
  /** Required locked-note fence: when true, renders nothing and offers no actions. */
  locked: boolean;
  replacesConvertedLines: boolean;
  lines: readonly NoteChecklistLine[];
  pendingLines: readonly NoteChecklistLine[];
  selectedLineKeys: ReadonlySet<string>;
  createdLineKeys: ReadonlySet<string>;
  boardId: string | null;
  listId: string | null;
  boardOptions: readonly SelectOption[];
  listOptions: readonly SelectOption[];
  selectedBoardName: string | null;
  selectedListName: string | null;
  listsLoading: boolean;
  listsError: string | null;
  outcomes: readonly NoteTaskLineOutcome[];
  outcomeDestination: {
    readonly boardName: string;
    readonly listName: string;
  } | null;
  offline: boolean;
  errorMessage: string | null;
  busy: boolean;
  locale?: Locale;
  onToggleLine: (lineKey: string, nextChecked: boolean) => void;
  onSelectBoard: (boardId: string) => void;
  onSelectList: (listId: string) => void;
  onRetryLists?: () => void;
  onRetry?: () => void;
}

export function NoteTaskConversionForm({
  locked,
  replacesConvertedLines,
  lines,
  pendingLines,
  selectedLineKeys,
  createdLineKeys,
  boardId,
  listId,
  boardOptions,
  listOptions,
  selectedBoardName,
  selectedListName,
  listsLoading,
  listsError,
  outcomes,
  outcomeDestination,
  offline,
  errorMessage,
  busy,
  locale = 'en',
  onToggleLine,
  onSelectBoard,
  onSelectList,
  onRetryLists,
  onRetry,
}: NoteTaskConversionFormProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (locked) {
    return null;
  }

  const destinationSummary =
    selectedBoardName && selectedListName
      ? formatMessage(
          m.notesTaskPreviewDestination,
          { board: selectedBoardName, list: selectedListName },
          locale
        )
      : null;

  return (
    <View style={{ gap: theme.space['4'] }}>
      {offline ? (
        <Banner
          testID="note-task-conversion-offline-banner"
          tone="offline"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      ) : null}

      {errorMessage ? (
        <Banner
          testID="note-task-conversion-error-banner"
          tone="error"
          title={errorMessage}
        />
      ) : null}

      <Section title={m.notesChecklist}>
        <View style={{ padding: theme.space['3'], gap: theme.space['1'] }}>
          {lines.map((line) => {
            const alreadyCreated = createdLineKeys.has(line.key);
            const checked = alreadyCreated || selectedLineKeys.has(line.key);
            return (
              <View key={line.key} style={styles.checkRow}>
                <View style={styles.checkWrap}>
                  <Checkbox
                    testID={`note-task-line-checkbox-${line.key}`}
                    checked={checked}
                    disabled={alreadyCreated || busy}
                    label={line.text}
                    onChange={(next) => onToggleLine(line.key, next)}
                  />
                </View>
                {alreadyCreated ? (
                  <Badge label={m.notesTaskResultCreated} tone="green" calm />
                ) : null}
              </View>
            );
          })}
        </View>
      </Section>

      <Select
        testID="note-task-board-select"
        label={m.notesTaskBoard}
        placeholder={m.notesTaskSelectBoardPlaceholder}
        closeLabel={m.commonClose}
        value={boardId}
        options={boardOptions}
        disabled={busy}
        onChange={onSelectBoard}
      />

      {listsLoading ? (
        <SkeletonRows
          testID="note-task-lists-loading"
          count={2}
          loadingLabel={m.commonLoading}
        />
      ) : listsError ? (
        <Banner
          testID="note-task-lists-error"
          tone="error"
          title={listsError}
          actionLabel={onRetryLists ? m.commonRetry : undefined}
          onAction={onRetryLists}
        />
      ) : boardId !== null && listOptions.length === 0 ? (
        <Banner
          testID="note-task-no-lists"
          tone="warning"
          title={m.notesTaskNoLists}
        />
      ) : (
        <Select
          testID="note-task-list-select"
          label={m.notesTaskList}
          placeholder={m.notesTaskSelectListPlaceholder}
          closeLabel={m.commonClose}
          value={listId}
          options={listOptions}
          disabled={busy || boardId === null || listOptions.length === 0}
          onChange={onSelectList}
        />
      )}

      {pendingLines.length > 0 ? (
        <Card testID="note-task-conversion-preview">
          <View style={{ gap: theme.space['2'] }}>
            <Text variant="ui">{m.notesTaskPreviewTitle}</Text>
            {destinationSummary ? (
              <Text
                testID="note-task-conversion-destination"
                variant="body-sm"
                tone="muted"
              >
                {destinationSummary}
              </Text>
            ) : null}
            <View style={{ gap: theme.space['1'] }}>
              {pendingLines.map((line) => (
                <Text
                  key={line.key}
                  testID={`note-task-preview-line-${line.key}`}
                  variant="body-sm"
                >
                  {line.text}
                </Text>
              ))}
            </View>
            {replacesConvertedLines ? (
              <Text variant="small" tone="muted">
                {m.notesTaskLinesKeptNotice}
              </Text>
            ) : null}
          </View>
        </Card>
      ) : null}

      {outcomes.length > 0 &&
      (outcomeDestination || (selectedBoardName && selectedListName)) ? (
        <NoteTaskConversionResults
          locked={locked}
          replacesConvertedLines={replacesConvertedLines}
          boardName={outcomeDestination?.boardName ?? selectedBoardName ?? ''}
          listName={outcomeDestination?.listName ?? selectedListName ?? ''}
          outcomes={outcomes}
          locale={locale}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  checkWrap: {
    flex: 1,
  },
});
