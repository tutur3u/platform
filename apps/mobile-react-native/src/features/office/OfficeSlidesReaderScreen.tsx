import React, { useEffect, useState } from 'react';
import {
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  IconButton,
  Screen,
  ScreenStateGate,
  Section,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type { OfficeSlidesDeck } from './types';

export interface OfficeSlidesReaderScreenProps {
  /** Account + workspace key; changing it resets slide index and presenter state. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  deck: OfficeSlidesDeck | null;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

export function OfficeSlidesReaderScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  deck,
  onBack,
  onRetry,
  errorDescription,
}: OfficeSlidesReaderScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [slideIndex, setSlideIndex] = useState(0);
  const [presenting, setPresenting] = useState(false);

  useEffect(() => {
    setSlideIndex(0);
    setPresenting(false);
  }, [scopeKey, deck?.id]);

  useEffect(() => {
    if (status === 'no-permission') {
      setPresenting(false);
    }
  }, [status]);

  useEffect(() => {
    if (!presenting) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setPresenting(false);
      return true;
    });
    return () => sub.remove();
  }, [presenting]);

  const slides = deck?.slides ?? [];
  const safeIndex =
    slides.length === 0
      ? 0
      : Math.max(0, Math.min(slideIndex, slides.length - 1));
  const currentSlide = slides[safeIndex] ?? null;
  const trimmedNotes = currentSlide?.speakerNotes?.trim() ?? '';

  const canRenderDeck =
    status !== 'no-permission' &&
    (status === 'ready' || (offline && deck !== null));
  const canPresent =
    canRenderDeck && Boolean(deck?.supported) && slides.length > 0;
  const screenTitle =
    status === 'no-permission'
      ? m.officeSlidesTitle
      : deck?.title || m.officeSlidesTitle;

  return (
    <Screen
      title={screenTitle}
      onBack={
        presenting && status !== 'no-permission'
          ? () => setPresenting(false)
          : onBack
      }
      backLabel={
        presenting && status !== 'no-permission'
          ? m.slidesPresentExit
          : m.navBack
      }
      headerRight={
        canPresent ? (
          <Button
            testID="slides-reader-present-toggle"
            label={presenting ? m.slidesPresentExit : m.slidesPresent}
            size="sm"
            variant={presenting ? 'outline' : 'primary'}
            onPress={() => setPresenting((prev) => !prev)}
          />
        ) : null
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={deck !== null}
        errorBanner={errorBanner}
        emptyIcon="easel-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.slidesPresentEmptyTitle,
          emptyDescription: m.slidesPresentEmptyDescription,
          errorTitle: m.officeLoadErrorTitle,
          errorDescription: errorDescription ?? m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {!deck || !deck.supported ? (
          <View style={styles.center}>
            <EmptyState
              testID="slides-reader-unsupported"
              icon="easel-outline"
              title={m.officeUnsupportedTitle}
              description={deck ? m.officeUnsupportedDescription : undefined}
            />
          </View>
        ) : slides.length === 0 ? (
          <View style={styles.center}>
            <EmptyState
              icon="easel-outline"
              title={m.slidesPresentEmptyTitle}
              description={m.slidesPresentEmptyDescription}
            />
          </View>
        ) : currentSlide ? (
          <ScrollView
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['3'],
              gap: theme.space['3'],
            }}
          >
            {!presenting ? (
              <View style={styles.rowBetween}>
                <Badge
                  testID="slides-reader-readonly-badge"
                  label={m.officeReadOnly}
                  tone="neutral"
                />
                <Text variant="small" tone="muted">
                  {formatMessage(
                    m.slidesCount,
                    { count: slides.length },
                    locale
                  )}
                </Text>
              </View>
            ) : null}

            <Card testID="slides-reader-canvas">
              <View
                style={[
                  styles.slideCanvas,
                  { padding: theme.space['4'], gap: theme.space['2'] },
                ]}
              >
                <Text variant="title" testID="slides-reader-heading">
                  {currentSlide.heading}
                </Text>
                <Text variant="body">{currentSlide.bodyText}</Text>
              </View>
            </Card>

            <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
              <IconButton
                testID="slides-reader-prev"
                icon="chevron-back"
                variant="surface"
                disabled={safeIndex <= 0}
                accessibilityLabel={m.slidesPrevious}
                onPress={() => setSlideIndex((idx) => Math.max(0, idx - 1))}
              />
              <Text
                testID="slides-reader-position"
                variant="ui-sm"
                align="center"
              >
                {formatMessage(
                  m.slidesPosition,
                  { position: safeIndex + 1, total: slides.length },
                  locale
                )}
              </Text>
              <IconButton
                testID="slides-reader-next"
                icon="chevron-forward"
                variant="surface"
                disabled={safeIndex >= slides.length - 1}
                accessibilityLabel={m.slidesNext}
                onPress={() =>
                  setSlideIndex((idx) => Math.min(slides.length - 1, idx + 1))
                }
              />
            </View>

            {!presenting ? (
              <>
                <ScrollView
                  horizontal
                  contentContainerStyle={{ gap: theme.space['2'] }}
                >
                  {slides.map((slide, idx) => {
                    const selected = idx === safeIndex;
                    return (
                      <Pressable
                        key={slide.index}
                        testID={`slides-thumb-${idx}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        accessibilityLabel={`${idx + 1}. ${slide.heading}`}
                        onPress={() => setSlideIndex(idx)}
                        style={[
                          styles.thumb,
                          {
                            minHeight: theme.mobile.touchTarget,
                            borderRadius: theme.radius.sm,
                            borderColor: selected
                              ? theme.colors.primary
                              : theme.colors.border,
                            borderWidth: selected ? 2 : 1,
                            backgroundColor: theme.colors.surface,
                            padding: theme.space['2'],
                          },
                        ]}
                      >
                        <Text
                          variant="label"
                          tone={selected ? 'primary' : 'muted'}
                        >
                          {String(idx + 1)}
                        </Text>
                        <Text variant="small" numberOfLines={2}>
                          {slide.heading}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                <Section title={m.slidesNotes}>
                  <Card testID="slides-reader-notes">
                    <Text
                      variant="body"
                      tone={trimmedNotes.length > 0 ? 'default' : 'muted'}
                    >
                      {trimmedNotes.length > 0
                        ? trimmedNotes
                        : m.slidesNotesEmpty}
                    </Text>
                  </Card>
                </Section>
              </>
            ) : null}
          </ScrollView>
        ) : null}
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  slideCanvas: { minHeight: 180, justifyContent: 'center' },
  thumb: { width: 120, justifyContent: 'space-between' },
});
