import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Button,
  Card,
  Screen,
  ScreenStateGate,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type { EducationFlashcard } from './types';

export interface EducationFlashcardStudyScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  scopeKey?: string;
  cards: readonly EducationFlashcard[];
  onRetry?: () => void;
  onBack?: () => void;
}

export function EducationFlashcardStudyScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  scopeKey = 'default',
  cards,
  onRetry,
  onBack,
}: EducationFlashcardStudyScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [index, setIndex] = useState(0);
  const [showBack, setShowBack] = useState(false);

  useEffect(() => {
    setIndex(0);
    setShowBack(false);
  }, [scopeKey]);

  const effectiveStatus: ScreenStatus =
    status === 'ready' && cards.length === 0 ? 'empty' : status;
  const safeIndex = cards.length > 0 ? Math.min(index, cards.length - 1) : 0;
  const current = cards[safeIndex];
  const hasNext = safeIndex + 1 < cards.length;
  const faceText = current
    ? (showBack ? current.back : current.front).trim()
    : '';

  return (
    <Screen
      title={m.educationLibraryFlashcardsLabel}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={cards.length > 0}
        errorBanner={errorBanner}
        emptyIcon="albums-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.educationLibraryFlashcardsLabel,
          emptyDescription: m.educationEmptyFlashcards,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {current ? (
          <ScrollView
            contentContainerStyle={{
              padding: theme.mobile.gutter,
              paddingBottom: theme.space['8'],
              gap: theme.space['4'],
            }}
          >
            <Text variant="small" tone="muted" testID="flashcard-position">
              {formatMessage(
                m.educationQuizScore,
                {
                  correct: safeIndex + 1,
                  total: cards.length,
                },
                locale
              )}
            </Text>
            <Card testID="flashcard-panel">
              <View style={styles.face}>
                <Text variant="heading">
                  {faceText.length > 0 ? faceText : m.educationEmptyFlashcards}
                </Text>
              </View>
            </Card>
            <View style={{ gap: theme.space['2'] }}>
              <Button
                label={
                  showBack
                    ? m.educationFlashcardShowPrompt
                    : m.educationFlashcardShowAnswer
                }
                variant="secondary"
                onPress={() => setShowBack((prev) => !prev)}
                fullWidth
                testID="flashcard-flip"
              />
              {hasNext ? (
                <Button
                  label={m.commonNext}
                  onPress={() => {
                    setIndex(safeIndex + 1);
                    setShowBack(false);
                  }}
                  fullWidth
                  testID="flashcard-next"
                />
              ) : null}
            </View>
          </ScrollView>
        ) : null}
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  face: {
    minHeight: 160,
    justifyContent: 'center',
  },
});
