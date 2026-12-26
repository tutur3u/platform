import React from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Banner, ListRow, Sheet, Text, useTheme } from '../../ui';

export interface DriveExportLinkActionsSheetProps {
  visible: boolean;
  relativePath: string | null;
  busy: boolean;
  errorText: string | null;
  locale?: Locale;
  hasCopy: boolean;
  hasShare: boolean;
  hasOpen: boolean;
  onCopy: () => void;
  onShare: () => void;
  onOpen: () => void;
  onClose: () => void;
}

export function DriveExportLinkActionsSheet({
  visible,
  relativePath,
  busy,
  errorText,
  locale = 'en',
  hasCopy,
  hasShare,
  hasOpen,
  onCopy,
  onShare,
  onOpen,
  onClose,
}: DriveExportLinkActionsSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.commonMoreOptions}
      closeLabel={m.commonClose}
      dismissDisabled={busy}
      testID="drive-export-link-actions-sheet"
    >
      {relativePath ? (
        <View style={{ gap: theme.space['2'] }}>
          <Text variant="small" tone="muted" numberOfLines={2}>
            {relativePath}
          </Text>
          {errorText ? (
            <Banner
              tone="error"
              title={errorText}
              testID="drive-export-link-action-error"
            />
          ) : null}
          <View>
            {hasCopy ? (
              <ListRow
                title={m.commonCopy}
                leadingIcon="copy-outline"
                disabled={busy}
                divider={hasShare || hasOpen}
                onPress={onCopy}
                testID="drive-export-action-copy"
              />
            ) : null}
            {hasShare ? (
              <ListRow
                title={m.commonShare}
                leadingIcon="share-outline"
                disabled={busy}
                divider={hasOpen}
                onPress={onShare}
                testID="drive-export-action-share"
              />
            ) : null}
            {hasOpen ? (
              <ListRow
                title={m.commonOpen}
                leadingIcon="open-outline"
                disabled={busy}
                onPress={onOpen}
                testID="drive-export-action-open"
              />
            ) : null}
          </View>
        </View>
      ) : null}
    </Sheet>
  );
}
