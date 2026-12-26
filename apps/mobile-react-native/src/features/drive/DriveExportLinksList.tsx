import React from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Banner, Card, IconButton, ListRow, Text, useTheme } from '../../ui';
import {
  formatSafeHttpsOriginLabel,
  resolveSafeHttpsUrl,
  type DriveExportLinkItem,
  type DriveExportLinksData,
} from './partsTypes';
import { formatDriveBytes } from './types';

export interface DriveExportLinksConfirmProps {
  folderPath: string;
  durationText: string;
  locale?: Locale;
}

export function DriveExportLinksConfirm({
  folderPath,
  durationText,
  locale = 'en',
}: DriveExportLinksConfirmProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <View style={{ gap: theme.space['3'] }} testID="drive-export-confirm">
      {folderPath.length > 0 ? (
        <Text
          variant="small"
          tone="muted"
          numberOfLines={2}
          testID="drive-export-folder-path"
        >
          {folderPath}
        </Text>
      ) : null}
      <Card padded={false}>
        <ListRow
          leadingIcon="globe-outline"
          leadingTone="orange"
          title={m.driveExportLinksAccessLabel}
          subtitle={m.driveExportLinksAccessValue}
          divider
          testID="drive-export-access-disclosure"
        />
        <ListRow
          leadingIcon="time-outline"
          leadingTone="blue"
          title={m.driveExportLinksDurationLabel}
          subtitle={durationText}
          testID="drive-export-duration-disclosure"
        />
      </Card>
    </View>
  );
}

export interface DriveExportLinksListProps {
  data: DriveExportLinksData;
  durationText: string;
  offline: boolean;
  feedback: string | null;
  errorText?: string | null;
  onRetryError?: () => void;
  hasAnyLinkAction: boolean;
  locale?: Locale;
  onSelectLink: (file: DriveExportLinkItem, safeUrl: string) => void;
}

export function DriveExportLinksList({
  data,
  durationText,
  offline,
  feedback,
  errorText = null,
  onRetryError,
  hasAnyLinkAction,
  locale = 'en',
  onSelectLink,
}: DriveExportLinksListProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <View style={{ gap: theme.space['3'] }} testID="drive-export-list">
      {errorText ? (
        <Banner
          tone="error"
          title={errorText}
          actionLabel={onRetryError ? m.commonRetry : undefined}
          onAction={onRetryError}
          testID="drive-export-inline-error"
        />
      ) : null}
      {offline ? (
        <Banner
          tone="offline"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          testID="drive-export-offline-banner"
        />
      ) : null}
      <Text
        variant="small"
        tone="muted"
        numberOfLines={2}
        testID="drive-export-folder-path"
      >
        {data.folderPath}
      </Text>
      <Banner
        tone="warning"
        title={m.driveExportLinksAccessValue}
        description={durationText}
        testID="drive-export-active-notice"
      />
      {feedback ? (
        <Banner
          tone="success"
          title={feedback}
          testID="drive-export-feedback-banner"
        />
      ) : null}
      <Card padded={false}>
        {data.files.map((file, index) => {
          const checkedUrl = resolveSafeHttpsUrl(file.url);
          const originLabel = formatSafeHttpsOriginLabel(checkedUrl);
          const sizeLabel =
            file.size !== undefined && file.size !== null && file.size > 0
              ? formatDriveBytes(file.size, locale)
              : null;
          const subtitle = checkedUrl
            ? [originLabel, sizeLabel].filter(Boolean).join(' · ')
            : m.driveExportLinksInvalidUrl;

          return (
            <ListRow
              key={`${file.relativePath}-${index}`}
              title={file.relativePath}
              subtitle={subtitle}
              divider={index < data.files.length - 1}
              testID={`drive-export-link-row-${index}`}
              trailing={
                checkedUrl && hasAnyLinkAction ? (
                  <IconButton
                    icon="ellipsis-horizontal"
                    accessibilityLabel={`${m.commonMoreOptions} ${file.relativePath}`}
                    onPress={() => onSelectLink(file, checkedUrl)}
                    testID={`drive-export-link-more-${index}`}
                  />
                ) : undefined
              }
            />
          );
        })}
      </Card>
    </View>
  );
}
