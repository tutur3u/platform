import React, { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import { Sheet, Text, useTheme } from '../../ui';
import { DOCUMENT_SWATCH_HUES } from './documentEditHelpers';
import type { DocumentColorChannel, DocumentSwatchHue } from './editTypes';

export interface DocumentColorSwatchSheetProps {
  /** Required account + workspace scope; closes when scope changes. */
  scopeKey: string;
  /** Current document id; closes when document changes. */
  documentId: string;
  visible: boolean;
  channel: DocumentColorChannel;
  selectedHue?: DocumentSwatchHue | null;
  locale?: Locale;
  onSelect: (hue: DocumentSwatchHue | null) => void;
  onClose: () => void;
  testID?: string;
}

function swatchLabel(
  hue: DocumentSwatchHue,
  m: ReturnType<typeof getMessages>
): string {
  switch (hue) {
    case 'yellow':
      return m.taskBoardDetailColorYellow;
    case 'orange':
      return m.taskBoardDetailColorOrange;
    case 'red':
      return m.taskBoardDetailColorRed;
    case 'pink':
      return m.taskBoardDetailColorPink;
    case 'purple':
      return m.taskBoardDetailColorPurple;
    case 'blue':
      return m.taskBoardDetailColorBlue;
    case 'green':
      return m.taskBoardDetailColorGreen;
    case 'gray':
      return m.taskBoardDetailColorGray;
  }
}

/**
 * Colour swatch sheet matching Flutter `DocumentSwatchSheet` (`document_format_toolbar.dart:66-175`).
 * Offers only the app's own 8 Sorbet hues plus None, for highlight or text color.
 */
export function DocumentColorSwatchSheet({
  scopeKey,
  documentId,
  visible,
  channel,
  selectedHue = null,
  locale = 'en',
  onSelect,
  onClose,
  testID = 'document-swatch-sheet',
}: DocumentColorSwatchSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const identity = `${scopeKey}:${documentId}`;

  const prevIdentityRef = useRef(identity);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const changed = prevIdentityRef.current !== identity;
    prevIdentityRef.current = identity;
    if (changed && visible) {
      onCloseRef.current();
    }
  }, [identity, visible]);

  const isHighlight = channel === 'highlight';
  const title = isHighlight
    ? m.documentsFormatHighlight
    : m.documentsFormatTextColor;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={title}
      closeLabel={m.commonClose}
      testID={testID}
    >
      <View
        style={[
          styles.grid,
          { gap: theme.space['3'], paddingVertical: theme.space['1'] },
        ]}
      >
        <Pressable
          testID="document-swatch-none"
          accessibilityRole="button"
          accessibilityLabel={m.documentsColorNone}
          accessibilityState={{ selected: selectedHue === null }}
          onPress={() => onSelect(null)}
          style={({ pressed }) => [
            styles.item,
            { opacity: pressed ? 0.78 : 1 },
          ]}
        >
          <View
            style={[
              styles.tile,
              {
                minWidth: theme.mobile.touchTarget,
                minHeight: theme.mobile.touchTarget,
                borderRadius: theme.radius.md,
                backgroundColor: theme.colors.background,
                borderColor:
                  selectedHue === null
                    ? theme.colors.ring
                    : theme.colors.border,
                borderWidth: selectedHue === null ? theme.focus.width : 1,
              },
            ]}
          >
            <Ionicons
              name="ban-outline"
              size={18}
              color={theme.colors.mutedForeground}
              accessible={false}
              importantForAccessibility="no"
            />
          </View>
          <Text variant="small" tone="muted" numberOfLines={1}>
            {m.documentsColorNone}
          </Text>
        </Pressable>

        {DOCUMENT_SWATCH_HUES.map((hue) => {
          const swatch = theme.hues[hue];
          const label = swatchLabel(hue, m);
          const selected = selectedHue === hue;
          const tileBg = isHighlight ? swatch.calm : theme.colors.background;
          const tileBorder = selected
            ? theme.colors.ring
            : isHighlight
              ? swatch.ink
              : theme.colors.border;

          return (
            <Pressable
              key={hue}
              testID={`document-swatch-${hue}`}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              onPress={() => onSelect(hue)}
              style={({ pressed }) => [
                styles.item,
                { opacity: pressed ? 0.78 : 1 },
              ]}
            >
              <View
                style={[
                  styles.tile,
                  {
                    minWidth: theme.mobile.touchTarget,
                    minHeight: theme.mobile.touchTarget,
                    borderRadius: theme.radius.md,
                    backgroundColor: tileBg,
                    borderColor: tileBorder,
                    borderWidth: selected ? theme.focus.width : 1,
                  },
                ]}
              >
                <Text
                  variant="heading"
                  style={{ color: swatch.ink, fontWeight: '700' }}
                >
                  A
                </Text>
              </View>
              <Text variant="small" tone="muted" numberOfLines={1}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  item: {
    width: 72,
    alignItems: 'center',
    gap: 4,
  },
  tile: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
