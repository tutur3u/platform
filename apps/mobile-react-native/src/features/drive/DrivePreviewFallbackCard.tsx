import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import { Button, Card, ListRow, Text, useTheme } from '../../ui';
import type { DrivePreviewClassification } from './partsTypes';

export interface DrivePreviewFallbackCardProps {
  fileName: string;
  fileTypeText: string;
  fileSizeText: string | null;
  classification: DrivePreviewClassification | null;
  locale?: Locale;
  opening?: boolean;
  disabled?: boolean;
  onOpenExternal?: () => void;
}

export function DrivePreviewFallbackCard({
  fileName,
  fileTypeText,
  fileSizeText,
  classification,
  locale = 'en',
  opening = false,
  disabled = false,
  onOpenExternal,
}: DrivePreviewFallbackCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isBlockedWeb = classification?.kind === 'blocked-web-document';

  return (
    <Card testID="drive-preview-fallback">
      <View style={{ gap: theme.space['3'] }}>
        <View style={[styles.header, { gap: theme.space['3'] }]}>
          <View
            style={[
              styles.iconCircle,
              {
                backgroundColor: isBlockedWeb
                  ? theme.hues.orange.calm
                  : theme.hues.blue.calm,
                borderRadius: theme.radius.full,
              },
            ]}
            accessible={false}
          >
            <Ionicons
              name={isBlockedWeb ? 'shield-outline' : 'document-outline'}
              size={24}
              color={isBlockedWeb ? theme.hues.orange.ink : theme.hues.blue.ink}
              accessible={false}
              importantForAccessibility="no"
            />
          </View>
          <View style={styles.titleBlock}>
            <Text
              variant="heading"
              numberOfLines={2}
              testID="drive-preview-file-name"
            >
              {fileName}
            </Text>
            <Text variant="body-sm" tone="muted">
              {isBlockedWeb
                ? m.drivePreviewWebFileBlocked
                : m.drivePreviewCannotShow}
            </Text>
          </View>
        </View>

        <View>
          <ListRow
            title={m.drivePreviewFileTypeLabel}
            value={fileTypeText}
            divider={Boolean(fileSizeText)}
            testID="drive-preview-file-type"
          />
          {fileSizeText ? (
            <ListRow
              title={m.drivePreviewFileSizeLabel}
              value={fileSizeText}
              testID="drive-preview-file-size"
            />
          ) : null}
        </View>

        {!isBlockedWeb ? (
          <Text variant="body-sm" tone="muted">
            {m.drivePreviewOpenElsewhereHint}
          </Text>
        ) : null}

        {onOpenExternal ? (
          <Button
            label={m.commonOpen}
            icon="open-outline"
            loading={opening}
            disabled={disabled}
            onPress={onOpenExternal}
            fullWidth
            testID="drive-preview-open-external"
          />
        ) : null}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconCircle: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBlock: {
    flex: 1,
    gap: 4,
  },
});
