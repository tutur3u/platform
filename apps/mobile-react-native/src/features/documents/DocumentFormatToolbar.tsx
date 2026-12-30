import React from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type TextStyle,
} from 'react-native';
import { getMessages, type Locale, type MessageKey } from '../../l10n';
import { IconButton, Text, useTheme, type IconName } from '../../ui';
import {
  DOCUMENT_FORMAT_TOOLBAR_GROUPS,
  DOCUMENT_INSERT_KINDS,
} from './documentEditHelpers';
import type {
  DocumentColorChannel,
  DocumentFormatActionId,
  DocumentInsertKind,
  DocumentToolbarSelectionState,
} from './editTypes';

export interface DocumentFormatToolbarProps {
  locale?: Locale;
  selection: DocumentToolbarSelectionState;
  readOnly?: boolean;
  disabled?: boolean;
  cameraAvailable?: boolean;
  onFormatAction: (action: DocumentFormatActionId) => void;
  onColor: (channel: DocumentColorChannel) => void;
  onLink: () => void;
  onInsert?: (kind: DocumentInsertKind) => void;
  testID?: string;
}

type FormatControlVisual =
  | { readonly kind: 'icon'; readonly icon: IconName }
  | {
      readonly kind: 'glyph';
      readonly glyph: string;
      readonly textStyle?: TextStyle;
    };

const FORMAT_VISUALS: Readonly<
  Record<DocumentFormatActionId, FormatControlVisual>
> = {
  undo: { kind: 'icon', icon: 'arrow-undo-outline' },
  redo: { kind: 'icon', icon: 'arrow-redo-outline' },
  heading1: { kind: 'glyph', glyph: 'H1', textStyle: { fontWeight: '700' } },
  heading2: { kind: 'glyph', glyph: 'H2', textStyle: { fontWeight: '700' } },
  heading3: { kind: 'glyph', glyph: 'H3', textStyle: { fontWeight: '700' } },
  bold: { kind: 'glyph', glyph: 'B', textStyle: { fontWeight: '700' } },
  italic: { kind: 'glyph', glyph: 'I', textStyle: { fontStyle: 'italic' } },
  underline: {
    kind: 'glyph',
    glyph: 'U',
    textStyle: { textDecorationLine: 'underline' },
  },
  strike: {
    kind: 'glyph',
    glyph: 'S',
    textStyle: { textDecorationLine: 'line-through' },
  },
  code: { kind: 'icon', icon: 'code-slash-outline' },
  subscript: { kind: 'glyph', glyph: 'X₂' },
  superscript: { kind: 'glyph', glyph: 'X²' },
  highlight: { kind: 'icon', icon: 'color-fill-outline' },
  textColor: { kind: 'icon', icon: 'color-palette-outline' },
  bullets: { kind: 'icon', icon: 'list-outline' },
  numbers: { kind: 'glyph', glyph: '1.' },
  checklist: { kind: 'icon', icon: 'checkbox-outline' },
  quote: { kind: 'glyph', glyph: '“' },
  codeBlock: { kind: 'glyph', glyph: '{}' },
  outdent: { kind: 'glyph', glyph: '⇤' },
  indent: { kind: 'glyph', glyph: '⇥' },
  alignLeft: { kind: 'glyph', glyph: 'L' },
  alignCenter: { kind: 'glyph', glyph: 'C' },
  alignRight: { kind: 'glyph', glyph: 'R' },
  link: { kind: 'icon', icon: 'link-outline' },
  divider: { kind: 'icon', icon: 'remove-outline' },
};

const FORMAT_LABEL_KEYS: Readonly<Record<DocumentFormatActionId, MessageKey>> =
  {
    undo: 'documentsFormatUndo',
    redo: 'documentsFormatRedo',
    heading1: 'documentsFormatHeading1',
    heading2: 'documentsFormatHeading2',
    heading3: 'documentsFormatHeading3',
    bold: 'documentsFormatBold',
    italic: 'documentsFormatItalic',
    underline: 'documentsFormatUnderline',
    strike: 'documentsFormatStrike',
    code: 'documentsFormatCode',
    subscript: 'documentsFormatSubscript',
    superscript: 'documentsFormatSuperscript',
    highlight: 'documentsFormatHighlight',
    textColor: 'documentsFormatTextColor',
    bullets: 'documentsFormatBullets',
    numbers: 'documentsFormatNumbers',
    checklist: 'documentsFormatChecklist',
    quote: 'documentsFormatQuote',
    codeBlock: 'documentsFormatCodeBlock',
    outdent: 'documentsFormatOutdent',
    indent: 'documentsFormatIndent',
    alignLeft: 'documentsFormatAlignLeft',
    alignCenter: 'documentsFormatAlignCenter',
    alignRight: 'documentsFormatAlignRight',
    link: 'documentsFormatLink',
    divider: 'documentsFormatDivider',
  };

const INSERT_META: Readonly<
  Record<
    DocumentInsertKind,
    { readonly icon: IconName; readonly labelKey: MessageKey }
  >
> = {
  table: { icon: 'grid-outline', labelKey: 'documentsInsertTable' },
  image: { icon: 'image-outline', labelKey: 'documentsInsertImage' },
  camera: { icon: 'camera-outline', labelKey: 'documentsInsertCamera' },
  video: { icon: 'videocam-outline', labelKey: 'documentsInsertVideo' },
  file: { icon: 'attach-outline', labelKey: 'documentsInsertFile' },
  mention: { icon: 'at-outline', labelKey: 'documentsInsertMention' },
};

function isActionSelected(
  action: DocumentFormatActionId,
  s: DocumentToolbarSelectionState
): boolean {
  switch (action) {
    case 'heading1':
      return s.headingLevel === 1;
    case 'heading2':
      return s.headingLevel === 2;
    case 'heading3':
      return s.headingLevel === 3;
    case 'bold':
      return s.bold;
    case 'italic':
      return s.italic;
    case 'underline':
      return s.underline;
    case 'strike':
      return s.strike;
    case 'code':
      return s.code;
    case 'subscript':
      return s.subscript;
    case 'superscript':
      return s.superscript;
    case 'highlight':
      return s.highlight;
    case 'textColor':
      return s.textColor;
    case 'bullets':
      return s.listKind === 'bullet';
    case 'numbers':
      return s.listKind === 'ordered';
    case 'checklist':
      return s.listKind === 'task';
    case 'quote':
      return s.blockquote;
    case 'codeBlock':
      return s.codeBlock;
    case 'alignLeft':
      return s.align === null || s.align === 'left';
    case 'alignCenter':
      return s.align === 'center';
    case 'alignRight':
      return s.align === 'right';
    case 'link':
      return s.link;
    default:
      return false;
  }
}

function isActionEnabled(
  action: DocumentFormatActionId,
  s: DocumentToolbarSelectionState
): boolean {
  if (action === 'undo') return s.canUndo;
  if (action === 'redo') return s.canRedo;
  if (action === 'outdent' || action === 'indent') return s.listKind !== null;
  return true;
}

interface GlyphToolbarButtonProps {
  glyph: string;
  accessibilityLabel: string;
  selected: boolean;
  disabled: boolean;
  textStyle?: TextStyle;
  onPress: () => void;
  testID: string;
}

function GlyphToolbarButton({
  glyph,
  accessibilityLabel,
  selected,
  disabled,
  textStyle,
  onPress,
  testID,
}: GlyphToolbarButtonProps) {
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
 * Formatting toolbar matching Flutter `DocumentFormatToolbar` (`document_format_toolbar.dart`)
 * and `documentFormatGroups` (`document_format_actions.dart`).
 * Exposes only the controls Flutter provides, grouped with hairline dividers.
 */
export function DocumentFormatToolbar({
  locale = 'en',
  selection,
  readOnly = false,
  disabled = false,
  cameraAvailable = false,
  onFormatAction,
  onColor,
  onLink,
  onInsert,
  testID = 'document-format-toolbar',
}: DocumentFormatToolbarProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const allDisabled = readOnly || disabled;

  const visibleInserts = onInsert
    ? DOCUMENT_INSERT_KINDS.filter(
        (kind) => kind !== 'camera' || cameraAvailable
      )
    : [];

  const handleFormatPress = (action: DocumentFormatActionId) => {
    if (allDisabled || !isActionEnabled(action, selection)) return;
    if (action === 'highlight') return onColor('highlight');
    if (action === 'textColor') return onColor('text');
    if (action === 'link') return onLink();
    onFormatAction(action);
  };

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
        {DOCUMENT_FORMAT_TOOLBAR_GROUPS.map((group, groupIndex) => (
          <React.Fragment key={group.join('-')}>
            {groupIndex > 0 ? (
              <View
                accessible={false}
                style={[
                  styles.divider,
                  {
                    backgroundColor: theme.colors.border,
                    marginHorizontal: theme.space['1'],
                  },
                ]}
              />
            ) : null}
            {group.map((action) => {
              const label = m[FORMAT_LABEL_KEYS[action]];
              const selected = isActionSelected(action, selection);
              const itemDisabled =
                allDisabled || !isActionEnabled(action, selection);
              const visual = FORMAT_VISUALS[action];
              const itemTestId = `document-format-${action}`;

              return visual.kind === 'icon' ? (
                <IconButton
                  key={action}
                  testID={itemTestId}
                  icon={visual.icon}
                  accessibilityLabel={label}
                  selected={selected}
                  disabled={itemDisabled}
                  onPress={() => handleFormatPress(action)}
                />
              ) : (
                <GlyphToolbarButton
                  key={action}
                  testID={itemTestId}
                  glyph={visual.glyph}
                  accessibilityLabel={label}
                  selected={selected}
                  disabled={itemDisabled}
                  textStyle={visual.textStyle}
                  onPress={() => handleFormatPress(action)}
                />
              );
            })}
          </React.Fragment>
        ))}

        {visibleInserts.length > 0 && onInsert ? (
          <>
            <View
              accessible={false}
              style={[
                styles.divider,
                {
                  backgroundColor: theme.colors.border,
                  marginHorizontal: theme.space['1'],
                },
              ]}
            />
            {visibleInserts.map((kind) => (
              <IconButton
                key={kind}
                testID={`document-insert-${kind}`}
                icon={INSERT_META[kind].icon}
                accessibilityLabel={m[INSERT_META[kind].labelKey]}
                disabled={allDisabled}
                onPress={() => {
                  if (!allDisabled) onInsert(kind);
                }}
              />
            ))}
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { borderTopWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center' },
  divider: { width: 1, height: 20 },
  glyphButton: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
});
