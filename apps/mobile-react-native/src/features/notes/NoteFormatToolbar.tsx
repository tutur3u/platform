import React from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type TextStyle,
} from 'react-native';
import { getMessages, type Locale, type MessageKey } from '../../l10n';
import { Badge, IconButton, Text, useTheme, type IconName } from '../../ui';
import type {
  NoteFormatActionId,
  NoteToolbarSelectionState,
} from './editTypes';

export interface NoteFormatToolbarProps {
  /** Required account + workspace scope. */
  scopeKey: string;
  /** Required locked-note fence: when true, renders nothing and offers no actions. */
  locked: boolean;
  selection: NoteToolbarSelectionState;
  readOnly?: boolean;
  disabled?: boolean;
  saving?: boolean;
  locale?: Locale;
  onAction: (action: NoteFormatActionId) => void;
  testID?: string;
}

type ToolbarControlVisual =
  | { readonly kind: 'icon'; readonly icon: IconName }
  | {
      readonly kind: 'glyph';
      readonly glyph: string;
      readonly textStyle?: TextStyle;
    };

/** Exact 9 toolbar controls present in Flutter `NoteEditor` (`note_editor.dart:78-117`). */
export const NOTE_FORMAT_TOOLBAR_ACTIONS: readonly NoteFormatActionId[] = [
  'bold',
  'italic',
  'bullets',
  'numbers',
  'highlight',
  'checklist',
  'convertToTask',
  'insertTable',
  'insertLink',
];

const ACTION_VISUALS: Readonly<
  Record<NoteFormatActionId, ToolbarControlVisual>
> = {
  bold: { kind: 'glyph', glyph: 'B', textStyle: { fontWeight: '700' } },
  italic: { kind: 'glyph', glyph: 'I', textStyle: { fontStyle: 'italic' } },
  bullets: { kind: 'icon', icon: 'list-outline' },
  numbers: { kind: 'glyph', glyph: '1.' },
  highlight: { kind: 'icon', icon: 'color-fill-outline' },
  checklist: { kind: 'icon', icon: 'checkbox-outline' },
  convertToTask: { kind: 'icon', icon: 'add-circle-outline' },
  insertTable: { kind: 'icon', icon: 'grid-outline' },
  insertLink: { kind: 'icon', icon: 'link-outline' },
};

const ACTION_LABEL_KEYS: Readonly<Record<NoteFormatActionId, MessageKey>> = {
  bold: 'documentsFormatBold',
  italic: 'documentsFormatItalic',
  bullets: 'documentsFormatBullets',
  numbers: 'documentsFormatNumbers',
  highlight: 'notesHighlight',
  checklist: 'notesChecklist',
  convertToTask: 'notesConvertToTask',
  insertTable: 'notesInsertTable',
  insertLink: 'notesInsertLink',
};

function isActionSelected(
  action: NoteFormatActionId,
  s: NoteToolbarSelectionState
): boolean {
  switch (action) {
    case 'bold':
      return s.bold;
    case 'italic':
      return s.italic;
    case 'bullets':
      return s.listKind === 'bullet';
    case 'numbers':
      return s.listKind === 'ordered';
    case 'highlight':
      return s.highlight;
    case 'checklist':
      return s.listKind === 'task';
    case 'insertLink':
      return s.link;
    default:
      return false;
  }
}

interface GlyphButtonProps {
  glyph: string;
  accessibilityLabel: string;
  selected: boolean;
  disabled: boolean;
  textStyle?: TextStyle;
  onPress: () => void;
  testID: string;
}

function GlyphButton({
  glyph,
  accessibilityLabel,
  selected,
  disabled,
  textStyle,
  onPress,
  testID,
}: GlyphButtonProps) {
  const theme = useTheme();
  const target = theme.mobile.touchTarget;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.glyphButton,
        {
          minWidth: target,
          minHeight: target,
          borderRadius: theme.radius.control,
          backgroundColor: selected ? theme.colors.accent : 'transparent',
          opacity: disabled ? 0.45 : pressed ? 0.78 : 1,
        },
      ]}
    >
      <Text variant="ui-sm" style={textStyle}>
        {glyph}
      </Text>
    </Pressable>
  );
}

/**
 * Notes formatting toolbar matching Flutter `NoteEditor` (`note_editor.dart:78-126`).
 * Renders only the 9 Flutter Notes actions plus the inline saving indicator.
 * Renders nothing when `locked === true`.
 */
export function NoteFormatToolbar({
  scopeKey: _scopeKey,
  locked,
  selection,
  readOnly = false,
  disabled = false,
  saving = false,
  locale = 'en',
  onAction,
  testID = 'note-format-toolbar',
}: NoteFormatToolbarProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (locked) {
    return null;
  }

  const allDisabled = readOnly || disabled;

  return (
    <View
      testID={testID}
      accessibilityRole="toolbar"
      accessibilityLabel={m.documentsFormatToolbarLabel}
      style={[
        styles.container,
        {
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.border,
          borderBottomColor: theme.colors.border,
        },
      ]}
    >
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[
          styles.row,
          {
            paddingHorizontal: theme.space['2'],
            paddingVertical: theme.space['1'],
          },
        ]}
      >
        {NOTE_FORMAT_TOOLBAR_ACTIONS.map((action) => {
          const label = m[ACTION_LABEL_KEYS[action]];
          const selected = isActionSelected(action, selection);
          const visual = ACTION_VISUALS[action];
          const itemTestId = `note-format-${action}`;

          return visual.kind === 'icon' ? (
            <IconButton
              key={action}
              testID={itemTestId}
              icon={visual.icon}
              accessibilityLabel={label}
              selected={selected}
              disabled={allDisabled}
              onPress={() => {
                if (!allDisabled) onAction(action);
              }}
            />
          ) : (
            <GlyphButton
              key={action}
              testID={itemTestId}
              glyph={visual.glyph}
              accessibilityLabel={label}
              selected={selected}
              disabled={allDisabled}
              textStyle={visual.textStyle}
              onPress={() => {
                if (!allDisabled) onAction(action);
              }}
            />
          );
        })}

        {saving ? (
          <View style={{ marginLeft: theme.space['2'] }}>
            <Badge
              testID="note-toolbar-saving"
              label={m.documentsSaving}
              tone="blue"
              calm
            />
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  glyphButton: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
});
