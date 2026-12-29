import React from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { IconButton, Text, useTheme } from '../../ui';
import type { SlidesMarkdownSlide } from './editTypes';
import { SlidesSlidePreview } from './SlidesSlidePreview';

export interface SlidesSlideStripProps {
  slides: readonly SlidesMarkdownSlide[];
  selectedIndex: number;
  onSelected: (index: number) => void;
  axis: 'vertical' | 'horizontal';
  locale?: Locale;
  onAddSlide?: () => void;
  addDisabled?: boolean;
  testID?: string;
}

export function SlidesSlideStrip({
  slides,
  selectedIndex,
  onSelected,
  axis,
  locale = 'en',
  onAddSlide,
  addDisabled = false,
  testID = 'slides-strip',
}: SlidesSlideStripProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const horizontal = axis === 'horizontal';

  return (
    <ScrollView
      testID={testID}
      horizontal={horizontal}
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={m.slidesSlides}
      contentContainerStyle={[
        styles.listContent,
        {
          padding: theme.space['2'],
          gap: theme.space['2'],
        },
      ]}
    >
      {slides.map((slide, idx) => {
        const position = idx + 1;
        const selected = idx === selectedIndex;
        const label = formatMessage(
          m.slidesPosition,
          { position, total: slides.length },
          locale
        );

        return (
          <Pressable
            key={`slide-${idx}-${slide.startOffset}`}
            testID={`slides-strip-item-${idx}`}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected }}
            onPress={() => onSelected(idx)}
            style={({ pressed }) => [
              styles.itemRow,
              horizontal ? styles.horizontalItem : styles.verticalItem,
              {
                minHeight: theme.mobile.touchTarget,
                gap: theme.space['1'],
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            <View style={styles.numberCol}>
              <Text
                variant="small"
                tone={selected ? 'primary' : 'muted'}
                align="right"
              >
                {String(position)}
              </Text>
            </View>
            <View
              style={[
                styles.thumbBorder,
                {
                  borderRadius: theme.radius.md,
                  borderColor: selected ? theme.colors.primary : 'transparent',
                  borderWidth: 2,
                },
              ]}
            >
              <View pointerEvents="none">
                <SlidesSlidePreview slide={slide} compact interactive={false} />
              </View>
            </View>
          </Pressable>
        );
      })}

      {onAddSlide ? (
        <View
          style={[
            styles.addCell,
            horizontal ? styles.horizontalAdd : styles.verticalAdd,
          ]}
        >
          <IconButton
            testID="slides-add-slide"
            icon="add"
            variant="surface"
            accessibilityLabel={m.slidesAddSlide}
            disabled={addDisabled}
            onPress={onAddSlide}
          />
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  listContent: {
    alignItems: 'stretch',
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  horizontalItem: {
    width: 120,
  },
  verticalItem: {
    width: '100%',
  },
  numberCol: {
    width: 20,
    paddingTop: 2,
  },
  thumbBorder: {
    flex: 1,
    overflow: 'hidden',
  },
  addCell: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  horizontalAdd: {
    width: 64,
    minHeight: 68,
  },
  verticalAdd: {
    paddingVertical: 8,
  },
});
