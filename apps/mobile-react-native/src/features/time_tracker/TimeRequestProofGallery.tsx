import React, { useEffect, useMemo, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { parseHttpUrl } from '../../logic/shared/url';
import { Card, IconButton, Text, useTheme } from '../../ui';

export interface TimeRequestProofGalleryProps {
  requestId: string;
  imageUrls: readonly string[];
  locale: Locale;
  onOpenProofImage?: (requestId: string, url: string, index: number) => void;
}

export function TimeRequestProofGallery({
  requestId,
  imageUrls,
  locale,
  onOpenProofImage,
}: TimeRequestProofGalleryProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setPreviewIndex(null);
    setFailedUrls({});
  }, [requestId]);

  const safeUrls = useMemo(
    () =>
      imageUrls
        .map((raw) => {
          const parsed = parseHttpUrl(raw);
          return parsed && parsed.scheme === 'https' ? parsed.href : null;
        })
        .filter((url): url is string => url !== null),
    [imageUrls]
  );

  if (safeUrls.length === 0) return null;

  const activePreviewUrl =
    previewIndex !== null && previewIndex >= 0 && previewIndex < safeUrls.length
      ? safeUrls[previewIndex]
      : null;

  return (
    <View style={{ gap: theme.space['2'] }} testID="time-request-proof-gallery">
      <View style={[styles.grid, { gap: theme.space['2'] }]}>
        {safeUrls.map((url, idx) => {
          const label = formatMessage(
            m.timerRequestProofPreviewTitle,
            { current: idx + 1, total: safeUrls.length },
            locale
          );
          const broken = Boolean(failedUrls[url]);

          return (
            <Pressable
              key={`${requestId}-proof-${idx}`}
              testID={`time-request-proof-thumb-${idx}`}
              accessibilityRole="button"
              accessibilityLabel={label}
              onPress={() => {
                setPreviewIndex(idx);
                onOpenProofImage?.(requestId, url, idx);
              }}
              style={[
                styles.thumb,
                {
                  borderRadius: theme.radius.md,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surfaceSunken,
                },
              ]}
            >
              {broken ? (
                <Ionicons
                  name="image-outline"
                  size={22}
                  color={theme.colors.mutedForeground}
                  accessible={false}
                />
              ) : (
                <Image
                  source={{ uri: url }}
                  style={styles.thumbImage}
                  resizeMode="cover"
                  onError={() =>
                    setFailedUrls((prev) => ({ ...prev, [url]: true }))
                  }
                />
              )}
            </Pressable>
          );
        })}
      </View>

      {activePreviewUrl && previewIndex !== null ? (
        <Card testID="time-request-proof-preview">
          <View style={{ gap: theme.space['2'] }}>
            <View style={styles.previewHeader}>
              <Text variant="ui-sm" style={styles.flex}>
                {formatMessage(
                  m.timerRequestProofPreviewTitle,
                  { current: previewIndex + 1, total: safeUrls.length },
                  locale
                )}
              </Text>
              {safeUrls.length > 1 ? (
                <View style={styles.previewNav}>
                  <IconButton
                    testID="time-request-proof-prev"
                    icon="chevron-back"
                    accessibilityLabel={m.commonPrevious}
                    disabled={previewIndex <= 0}
                    onPress={() =>
                      setPreviewIndex((prev) =>
                        prev !== null && prev > 0 ? prev - 1 : prev
                      )
                    }
                  />
                  <IconButton
                    testID="time-request-proof-next"
                    icon="chevron-forward"
                    accessibilityLabel={m.commonNext}
                    disabled={previewIndex >= safeUrls.length - 1}
                    onPress={() =>
                      setPreviewIndex((prev) =>
                        prev !== null && prev < safeUrls.length - 1
                          ? prev + 1
                          : prev
                      )
                    }
                  />
                </View>
              ) : null}
              <IconButton
                testID="time-request-proof-preview-close"
                icon="close"
                accessibilityLabel={m.commonClose}
                onPress={() => setPreviewIndex(null)}
              />
            </View>
            <Image
              source={{ uri: activePreviewUrl }}
              style={[
                styles.previewImage,
                {
                  borderRadius: theme.radius.md,
                  backgroundColor: theme.colors.surfaceSunken,
                },
              ]}
              resizeMode="contain"
            />
          </View>
        </Card>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  thumb: {
    width: 72,
    height: 72,
    minWidth: 44,
    minHeight: 44,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  previewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  previewNav: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  previewImage: {
    width: '100%',
    height: 220,
  },
});
