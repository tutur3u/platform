import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  EmptyState,
  ScreenStateGate,
  Section,
  Sheet,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { CalendarConnectionAccountCard } from './CalendarConnectionAccountCard';
import type {
  CalendarAccountConnection,
  CalendarConnectedAccount,
  CalendarConnectionProvider,
} from './partsTypes';

export interface CalendarConnectionsSheetProps {
  scopeKey: string;
  visible: boolean;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  canManage?: boolean;
  accounts: readonly CalendarConnectedAccount[];
  connections: readonly CalendarAccountConnection[];
  togglingIds?: readonly string[];
  disconnectingId?: string | null;
  integrationsEnabled?: boolean;
  onToggleConnection?: (
    connection: CalendarAccountConnection,
    enabled: boolean
  ) => void | Promise<void>;
  onDisconnectAccount?: (
    account: CalendarConnectedAccount
  ) => void | Promise<void>;
  /**
   * Callback invoked when the user requests connecting an external calendar provider.
   * Sign-in, OAuth URLs, tokens, and web views are intentionally handled outside this sheet.
   */
  onRequestConnectProvider?: (provider: CalendarConnectionProvider) => void;
  onRetry?: () => void;
  onClose: () => void;
}

export function CalendarConnectionsSheet({
  scopeKey,
  visible,
  status,
  offline = false,
  errorBanner = null,
  errorDescription,
  locale = 'en',
  canManage = true,
  accounts,
  connections,
  togglingIds = [],
  disconnectingId = null,
  integrationsEnabled = false,
  onToggleConnection,
  onDisconnectAccount,
  onRequestConnectProvider,
  onRetry,
  onClose,
}: CalendarConnectionsSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const [expandedIds, setExpandedIds] = useState<readonly string[]>(() =>
    accounts.map((a) => a.id)
  );
  const [accountPendingDisconnect, setAccountPendingDisconnect] =
    useState<CalendarConnectedAccount | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localTogglingIds, setLocalTogglingIds] = useState<readonly string[]>(
    []
  );

  const knownAccountIdsRef = useRef<Set<string>>(
    new Set(accounts.map((a) => a.id))
  );
  const scopeGenRef = useRef(0);
  const activeSubmitGenRef = useRef(-1);
  const prevScopeRef = useRef(scopeKey);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    scopeGenRef.current += 1;
    const allIds = accounts.map((a) => a.id);
    knownAccountIdsRef.current = new Set(allIds);
    setExpandedIds(allIds);
    setAccountPendingDisconnect(null);
    setLocalError(null);
    setLocalTogglingIds([]);
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey;
      if (visible) {
        onCloseRef.current();
      }
    }
    // Reset expansion, dialogs, and transient errors and close sheet on scope change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);

  useEffect(() => {
    if (!visible) {
      setAccountPendingDisconnect(null);
    }
  }, [visible]);

  useEffect(() => {
    const added: string[] = [];
    for (const account of accounts) {
      if (!knownAccountIdsRef.current.has(account.id)) {
        knownAccountIdsRef.current.add(account.id);
        added.push(account.id);
      }
    }
    if (added.length > 0) {
      setExpandedIds((prev) => [...prev, ...added]);
    }
  }, [accounts]);

  const disconnectLock = useSubmitLock({
    locked: Boolean(disconnectingId),
    onError: () => {
      if (activeSubmitGenRef.current !== scopeGenRef.current) return;
      setLocalError(m.calendarConnectionsDisconnectFailed);
    },
  });

  const connectionsByAccount = useMemo(() => {
    const grouped = new Map<string, CalendarAccountConnection[]>();
    for (const conn of connections) {
      const list = grouped.get(conn.accountId) ?? [];
      list.push(conn);
      grouped.set(conn.accountId, list);
    }
    return grouped;
  }, [connections]);

  const togglingSet = useMemo(
    () => new Set([...togglingIds, ...localTogglingIds]),
    [togglingIds, localTogglingIds]
  );

  const toggleExpand = (accountId: string) => {
    setExpandedIds((prev) =>
      prev.includes(accountId)
        ? prev.filter((id) => id !== accountId)
        : [...prev, accountId]
    );
  };

  const handleToggleConnection = (
    conn: CalendarAccountConnection,
    enabled: boolean
  ) => {
    if (
      offline ||
      !canManage ||
      !onToggleConnection ||
      togglingSet.has(conn.id)
    )
      return;
    setLocalError(null);
    const gen = scopeGenRef.current;
    setLocalTogglingIds((prev) => [...prev, conn.id]);
    Promise.resolve()
      .then(() => onToggleConnection(conn, enabled))
      .catch(() => {
        if (gen !== scopeGenRef.current) return;
        setLocalError(m.calendarConnectionsToggleFailed);
      })
      .finally(() => {
        if (gen !== scopeGenRef.current) return;
        setLocalTogglingIds((prev) => prev.filter((id) => id !== conn.id));
      });
  };

  const handleConfirmDisconnect = () => {
    if (
      offline ||
      !canManage ||
      !accountPendingDisconnect ||
      !onDisconnectAccount
    )
      return;
    const target = accountPendingDisconnect;
    const gen = scopeGenRef.current;
    activeSubmitGenRef.current = gen;
    setLocalError(null);
    disconnectLock.run(async () => {
      await onDisconnectAccount(target);
      if (gen !== scopeGenRef.current) return;
      setAccountPendingDisconnect(null);
    });
  };

  const gateStatus: ScreenStatus =
    status === 'empty' && !offline ? 'ready' : status;

  return (
    <>
      <Sheet
        testID="calendar-connections-sheet"
        visible={visible}
        onClose={onClose}
        title={m.calendarConnectionsTitle}
        closeLabel={m.commonClose}
        dismissDisabled={disconnectLock.isLocked}
      >
        <ScreenStateGate
          status={gateStatus}
          offline={offline}
          hasSavedContent={accounts.length > 0}
          errorBanner={localError ?? errorBanner}
          emptyIcon="unlink-outline"
          onRetry={onRetry}
          labels={{
            loading: m.commonLoading,
            emptyTitle: m.calendarConnectionsEmpty,
            errorTitle: m.calendarLoadError,
            errorDescription: errorDescription ?? m.homeSectionLoadFailed,
            retryLabel: m.commonRetry,
            offlineTitle: m.screenOfflineTitle,
            offlineDescription: m.screenOfflineDescription,
            noPermissionTitle: m.screenNoPermissionTitle,
            noPermissionDescription: m.screenNoPermissionDescription,
          }}
        >
          <View style={{ gap: theme.space['4'] }}>
            {!isNoPermission && accounts.length > 0 ? (
              <Section title={m.calendarConnectionsAccounts} grouped={false}>
                <View style={{ gap: theme.space['3'] }}>
                  {accounts.map((account) => (
                    <CalendarConnectionAccountCard
                      key={account.id}
                      account={account}
                      connections={connectionsByAccount.get(account.id) ?? []}
                      togglingSet={togglingSet}
                      isExpanded={expandedIds.includes(account.id)}
                      isDisconnecting={disconnectingId === account.id}
                      disconnectLocked={disconnectLock.isLocked}
                      offline={offline}
                      canManage={canManage}
                      locale={locale}
                      onToggleExpand={() => toggleExpand(account.id)}
                      onToggleConnection={
                        onToggleConnection ? handleToggleConnection : undefined
                      }
                      onRequestDisconnect={
                        onDisconnectAccount
                          ? () => {
                              setLocalError(null);
                              setAccountPendingDisconnect(account);
                            }
                          : undefined
                      }
                    />
                  ))}
                </View>
              </Section>
            ) : null}

            {!isNoPermission &&
            integrationsEnabled &&
            canManage &&
            onRequestConnectProvider ? (
              <Section title={m.calendarConnectionsAddAccount} grouped={false}>
                <View style={[styles.addRow, { gap: theme.space['3'] }]}>
                  <Button
                    testID="calendar-connections-add-google"
                    label="Google"
                    variant="outline"
                    icon="calendar-outline"
                    disabled={offline}
                    onPress={() => onRequestConnectProvider('google')}
                    style={styles.flex}
                  />
                  <Button
                    testID="calendar-connections-add-microsoft"
                    label="Outlook"
                    variant="outline"
                    icon="calendar-number-outline"
                    disabled={offline}
                    onPress={() => onRequestConnectProvider('microsoft')}
                    style={styles.flex}
                  />
                </View>
              </Section>
            ) : null}

            {!isNoPermission && accounts.length === 0 ? (
              <EmptyState
                testID="calendar-connections-empty"
                icon="unlink-outline"
                tone="gray"
                title={m.calendarConnectionsEmpty}
              />
            ) : null}
          </View>
        </ScreenStateGate>
      </Sheet>

      <Dialog
        testID="calendar-disconnect-dialog"
        visible={accountPendingDisconnect !== null}
        title={m.calendarConnectionsDisconnect}
        description={
          accountPendingDisconnect
            ? formatMessage(
                m.calendarConnectionsDisconnectConfirm,
                {
                  account:
                    accountPendingDisconnect.accountEmail ??
                    accountPendingDisconnect.provider,
                },
                locale
              )
            : undefined
        }
        confirmLabel={m.calendarConnectionsDisconnect}
        cancelLabel={m.calendarEventCancel}
        destructive
        confirmLoading={disconnectLock.isLocked}
        onCancel={() => {
          setLocalError(null);
          setAccountPendingDisconnect(null);
        }}
        onConfirm={handleConfirmDisconnect}
      >
        {localError ? (
          <Banner
            testID="calendar-disconnect-dialog-error"
            tone="error"
            title={localError}
          />
        ) : null}
      </Dialog>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  addRow: { flexDirection: 'row', alignItems: 'center' },
});
