import React, { useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  Modal,
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  EmptyState,
  IconButton,
  Text,
  useReducedMotion,
  useTheme,
} from '../../ui';
import type {
  SlidesImageSourceResolver,
  SlidesMarkdownSlide,
} from './editTypes';
import { SlidesSlidePreview } from './SlidesSlidePreview';

export interface SlidesPresenterOverlayProps {
  /** Account + workspace key; changing it resets presenter index. */
  scopeKey: string;
  deckId: string;
  visible: boolean;
  slides: readonly SlidesMarkdownSlide[];
  initialIndex: number;
  locale?: Locale;
  onExit: (lastIndex: number) => void;
  onOpenLink?: (url: string) => void;
  resolveImageSource?: SlidesImageSourceResolver;
}

function clampSlideIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  return Math.max(0, Math.min(index, count - 1));
}

/**
 * Full-screen slide presenter mirroring Flutter `SlidesPresentPage`:
 * left-third tap moves back, right two-thirds tap moves forward, hardware back
 * exits and reports the last viewed slide index.
 */
export function SlidesPresenterOverlay({
  scopeKey,
  deckId,
  visible,
  slides,
  initialIndex,
  locale = 'en',
  onExit,
  onOpenLink: _onOpenLink,
  resolveImageSource,
}: SlidesPresenterOverlayProps) {
  const theme = useTheme();
  const reducedMotion = useReducedMotion();
  const m = getMessages(locale);

  const [index, setIndex] = useState(() =>
    clampSlideIndex(initialIndex, slides.length)
  );
  const [stageWidth, setStageWidth] = useState(0);
  const prevOpenRef = useRef({ scopeKey, deckId, visible });

  useEffect(() => {
    const prev = prevOpenRef.current;
    const identityChanged =
      prev.scopeKey !== scopeKey || prev.deckId !== deckId;
    const justOpened = !prev.visible && visible;
    prevOpenRef.current = { scopeKey, deckId, visible };

    if (identityChanged || justOpened) {
      setIndex(clampSlideIndex(initialIndex, slides.length));
    }
  }, [scopeKey, deckId, visible, initialIndex, slides.length]);

  useEffect(() => {
    setIndex((prev) => clampSlideIndex(prev, slides.length));
  }, [slides.length]);

  const safeIndex = clampSlideIndex(index, slides.length);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onExit(safeIndex);
      return true;
    });
    return () => sub.remove();
  }, [visible, safeIndex, onExit]);

  const step = (delta: number) => {
    if (slides.length === 0) return;
    setIndex((prev) => clampSlideIndex(prev + delta, slides.length));
  };

  const handleStageLayout = (event: LayoutChangeEvent) => {
    setStageWidth(event.nativeEvent.layout.width);
  };

  const handleStagePress = (event: GestureResponderEvent) => {
    const x = event.nativeEvent.locationX;
    if (stageWidth > 0 && x < stageWidth / 3) {
      step(-1);
    } else {
      step(1);
    }
  };

  const handleExit = () => {
    onExit(safeIndex);
  };

  const total = slides.length;
  const currentSlide = slides[safeIndex] ?? null;

  return (
    <Modal
      visible={visible}
      animationType={reducedMotion ? 'none' : 'fade'}
      onRequestClose={handleExit}
      statusBarTranslucent
    >
      <SafeAreaView
        testID="slides-presenter-overlay"
        style={[styles.root, { backgroundColor: theme.colors.background }]}
      >
        {total === 0 ? (
          <View style={styles.center}>
            <EmptyState
              testID="slides-presenter-empty"
              icon="easel-outline"
              title={m.slidesPresentEmptyTitle}
              description={m.slidesPresentEmptyDescription}
              actionLabel={m.slidesPresentExit}
              onAction={handleExit}
            />
          </View>
        ) : (
          <View style={styles.root}>
            <Pressable
              testID="slides-presenter-stage"
              onLayout={handleStageLayout}
              onPress={handleStagePress}
              accessibilityRole="button"
              accessibilityLabel={formatMessage(
                m.slidesPosition,
                { position: safeIndex + 1, total },
                locale
              )}
              style={[styles.stage, { padding: theme.space['4'] }]}
            >
              <View style={styles.slideWrap}>
                <SlidesSlidePreview
                  testID="slides-presenter-slide"
                  slide={currentSlide}
                  interactive={false}
                  resolveImageSource={resolveImageSource}
                />
              </View>
            </Pressable>

            <View
              style={[
                styles.controls,
                {
                  paddingHorizontal: theme.space['4'],
                  paddingBottom: theme.space['4'],
                  gap: theme.space['2'],
                },
              ]}
            >
              <IconButton
                testID="slides-presenter-exit"
                icon="close"
                accessibilityLabel={m.slidesPresentExit}
                onPress={handleExit}
              />
              <View style={styles.navGroup}>
                <IconButton
                  testID="slides-presenter-prev"
                  icon="chevron-back"
                  variant="surface"
                  accessibilityLabel={m.slidesPrevious}
                  disabled={safeIndex <= 0}
                  onPress={() => step(-1)}
                />
                <Text
                  testID="slides-presenter-position"
                  variant="ui-sm"
                  tone="muted"
                  align="center"
                  style={{ minWidth: 96 }}
                >
                  {formatMessage(
                    m.slidesPosition,
                    { position: safeIndex + 1, total },
                    locale
                  )}
                </Text>
                <IconButton
                  testID="slides-presenter-next"
                  icon="chevron-forward"
                  variant="surface"
                  accessibilityLabel={m.slidesNext}
                  disabled={safeIndex >= total - 1}
                  onPress={() => step(1)}
                />
              </View>
              <View style={styles.spacer} />
            </View>
          </View>
        )}
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
  },
  stage: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  slideWrap: {
    width: '100%',
    maxWidth: 960,
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  navGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  spacer: {
    width: 44,
  },
});
