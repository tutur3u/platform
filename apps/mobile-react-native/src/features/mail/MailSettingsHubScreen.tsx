import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  ListRow,
  Screen,
  ScreenStateGate,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  resolveMailboxSettingsAccess,
  type MailSettingsMailboxAccess,
  type MailSettingsMailboxAccount,
} from './mailSettingsTypes';

export interface MailSettingsHubScreenProps {
  /** Required account and workspace scope key; changing it resets selection state. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  mailboxes: readonly MailSettingsMailboxAccount[];
  refreshing?: boolean;
  onSelectMailbox: (
    mailbox: MailSettingsMailboxAccount,
    access: MailSettingsMailboxAccess
  ) => void | Promise<void>;
  onRefresh?: () => void | Promise<void>;
  onRetry?: () => void;
  onBack?: () => void;
}

const keyExtractor = (item: MailSettingsMailboxAccount) => item.id;

export function MailSettingsHubScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  mailboxes,
  refreshing = false,
  onSelectMailbox,
  onRefresh,
  onRetry,
  onBack,
}: MailSettingsHubScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [openingId, setOpeningId] = useState<string | null>(null);
  const scopeGenerationRef = useRef(0);
  const prevScopeRef = useRef(scopeKey);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    scopeGenerationRef.current += 1;
    setOpeningId(null);
  }, [scopeKey]);

  const handleSelect = useCallback(
    (box: MailSettingsMailboxAccount) => {
      if (status === 'no-permission' || openingId !== null) return;
      const access = resolveMailboxSettingsAccess(box);
      const callGeneration = scopeGenerationRef.current;
      setOpeningId(box.id);
      Promise.resolve()
        .then(() => onSelectMailbox(box, access))
        .catch(() => undefined)
        .finally(() => {
          if (scopeGenerationRef.current === callGeneration) {
            setOpeningId(null);
          }
        });
    },
    [onSelectMailbox, openingId, status]
  );

  const effectiveStatus: ScreenStatus =
    status === 'ready' && mailboxes.length === 0 ? 'empty' : status;

  const listContentStyle = useMemo(
    () => ({
      padding: theme.mobile.gutter,
      paddingBottom: theme.space['8'],
    }),
    [theme.mobile.gutter, theme.space]
  );

  const refreshControl = onRefresh ? (
    <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
  ) : undefined;

  const renderItem = useCallback(
    ({ item, index }: ListRenderItemInfo<MailSettingsMailboxAccount>) => {
      const address = item.address?.trim() || m.mailMailbox;
      const isFirst = index === 0;
      const isLast = index === mailboxes.length - 1;

      return (
        <View
          style={[
            styles.rowFrame,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              borderTopLeftRadius: isFirst ? theme.radius.lg : 0,
              borderTopRightRadius: isFirst ? theme.radius.lg : 0,
              borderBottomLeftRadius: isLast ? theme.radius.lg : 0,
              borderBottomRightRadius: isLast ? theme.radius.lg : 0,
              borderTopWidth: isFirst ? 1 : 0,
              borderBottomWidth: isLast ? 1 : 0,
            },
          ]}
        >
          <ListRow
            testID={`mail-settings-mailbox-${item.id}`}
            title={address}
            leadingIcon="at-outline"
            showChevron
            divider={!isLast}
            disabled={openingId !== null}
            accessibilityLabel={address}
            onPress={() => handleSelect(item)}
          />
        </View>
      );
    },
    [
      handleSelect,
      m.mailMailbox,
      mailboxes.length,
      openingId,
      theme.colors.border,
      theme.colors.surface,
      theme.radius.lg,
    ]
  );

  return (
    <Screen
      title={m.mailSettings}
      onBack={onBack}
      backLabel={m.navBack}
      testID="mail-settings-hub-screen"
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={mailboxes.length > 0}
        errorBanner={errorBanner}
        emptyIcon="mail-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.mailNoMailboxes,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.mailTitle,
          noPermissionDescription: m.mailAccessRequired,
        }}
      >
        <FlatList
          key={scopeKey}
          data={mailboxes}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          refreshControl={refreshControl}
          contentContainerStyle={listContentStyle}
          keyboardShouldPersistTaps="handled"
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  rowFrame: {
    borderLeftWidth: 1,
    borderRightWidth: 1,
    overflow: 'hidden',
  },
});
