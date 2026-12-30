import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Card, Checkbox, IconButton, Text, useTheme } from '../../ui';
import type {
  NoteChecklistCursorSelection,
  NoteChecklistItem,
} from './editTypes';

export interface NoteChecklistPanelProps {
  /** Required account + workspace scope. */
  scopeKey: string;
  /** Current note id. */
  noteId: string | null;
  /** Required locked-note fence: when true, renders nothing and offers no actions. */
  locked: boolean;
  items: readonly NoteChecklistItem[];
  readOnly: boolean;
  activeCursorIndex?: number | null;
  canConvertToTask?: boolean;
  locale?: Locale;
  /** Toggles ONLY the tapped checklist line. */
  onToggleItem: (index: number) => void;
  /** Selects a checklist item as the active cursor line and opens task conversion for it. */
  onConvertItem?: (selection: NoteChecklistCursorSelection) => void;
  testID?: string;
}

/**
 * Interactive checklist strip for notes:
 * - Tapping a checkbox changes ONLY that line (disabled when `readOnly`).
 * - Converting a checklist line targets ONLY that exact line.
 * - Renders nothing when `locked === true` or there are no checklist items.
 */
export function NoteChecklistPanel({
  scopeKey: _scopeKey,
  noteId: _noteId,
  locked,
  items,
  readOnly,
  activeCursorIndex = null,
  canConvertToTask = false,
  locale = 'en',
  onToggleItem,
  onConvertItem,
  testID = 'note-checklist-panel',
}: NoteChecklistPanelProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (locked || items.length === 0) {
    return null;
  }

  return (
    <Card testID={testID} style={{ gap: theme.space['2'] }}>
      <Text variant="ui-sm" tone="muted">
        {m.notesChecklist}
      </Text>

      <View style={{ gap: theme.space['1'] }}>
        {items.map((item) => {
          const isCursorLine = activeCursorIndex === item.index;
          const canConvertLine =
            canConvertToTask &&
            !readOnly &&
            onConvertItem !== undefined &&
            item.text.trim().length > 0;

          return (
            <View
              key={item.key}
              testID={`note-checklist-row-${item.index}`}
              style={[
                styles.row,
                {
                  gap: theme.space['2'],
                  borderRadius: theme.radius.sm,
                  backgroundColor: isCursorLine
                    ? theme.colors.accent
                    : 'transparent',
                  paddingHorizontal: theme.space['1'],
                },
              ]}
            >
              <View style={styles.checkboxWrap}>
                <Checkbox
                  testID={`note-checklist-toggle-${item.index}`}
                  checked={item.checked}
                  disabled={readOnly}
                  label={item.text}
                  onChange={() => {
                    if (!readOnly) onToggleItem(item.index);
                  }}
                />
              </View>

              {canConvertLine ? (
                <IconButton
                  testID={`note-checklist-convert-${item.index}`}
                  icon="add-circle-outline"
                  accessibilityLabel={m.notesConvertToTask}
                  onPress={() =>
                    onConvertItem({
                      index: item.index,
                      path: item.path,
                      start: item.start,
                      length: item.length,
                      text: item.text,
                      checked: item.checked,
                    })
                  }
                />
              ) : null}
            </View>
          );
        })}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  checkboxWrap: {
    flex: 1,
  },
});
