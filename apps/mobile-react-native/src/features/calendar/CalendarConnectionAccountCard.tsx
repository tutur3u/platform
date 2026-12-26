import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import { Badge, Button, Card, ListRow, Switch, Text, useTheme } from '../../ui';
import { resolveCalendarHue } from './timelineAxis';
import type {
  CalendarAccountConnection,
  CalendarConnectedAccount,
  CalendarConnectionProvider,
} from './partsTypes';

function providerBadgeLabel(provider: CalendarConnectionProvider): string {
  return provider === 'google' ? 'Google' : 'Microsoft';
}

export interface CalendarConnectionAccountCardProps {
  account: CalendarConnectedAccount;
  connections: readonly CalendarAccountConnection[];
  togglingSet: ReadonlySet<string>;
  isExpanded: boolean;
  isDisconnecting: boolean;
  disconnectLocked: boolean;
  offline?: boolean;
  canManage: boolean;
  locale: Locale;
  onToggleExpand: () => void;
  onToggleConnection?: (
    connection: CalendarAccountConnection,
    enabled: boolean
  ) => void;
  onRequestDisconnect?: () => void;
}

export function CalendarConnectionAccountCard({
  account,
  connections,
  togglingSet,
  isExpanded,
  isDisconnecting,
  disconnectLocked,
  offline = false,
  canManage,
  locale,
  onToggleExpand,
  onToggleConnection,
  onRequestDisconnect,
}: CalendarConnectionAccountCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const providerName = providerBadgeLabel(account.provider);

  return (
    <Card testID={`calendar-account-card-${account.id}`} padded={false}>
      <Pressable
        testID={`calendar-account-toggle-${account.id}`}
        accessibilityRole="button"
        accessibilityLabel={[
          account.displayName,
          account.accountEmail,
          providerName,
        ]
          .filter(Boolean)
          .join(', ')}
        accessibilityState={{ expanded: isExpanded }}
        onPress={onToggleExpand}
        style={[
          styles.accountHeader,
          {
            minHeight: theme.mobile.listRowMinHeight,
            paddingHorizontal: theme.space['4'],
            paddingVertical: theme.space['3'],
            gap: theme.space['3'],
          },
        ]}
      >
        <View
          style={[
            styles.providerIconCircle,
            {
              backgroundColor: theme.colors.accent,
              borderRadius: theme.radius.full,
            },
          ]}
          accessible={false}
        >
          <Ionicons
            name="calendar-outline"
            size={18}
            color={theme.colors.foreground}
            accessible={false}
          />
        </View>

        <View style={styles.flex}>
          <Text variant="ui" numberOfLines={1}>
            {account.displayName}
          </Text>
          {account.accountEmail ? (
            <Text variant="body-sm" tone="muted" numberOfLines={1}>
              {account.accountEmail}
            </Text>
          ) : null}
        </View>

        <View style={[styles.headerMeta, { gap: theme.space['2'] }]}>
          {account.disconnectPending ? (
            <Badge
              testID={`calendar-account-pending-${account.id}`}
              label={m.offlineEditQueued}
              tone="orange"
              calm
            />
          ) : null}
          <Badge label={providerName} tone="primary" />
          <Ionicons
            name={isExpanded ? 'chevron-up' : 'chevron-down'}
            size={18}
            color={theme.colors.mutedForeground}
            accessible={false}
          />
        </View>
      </Pressable>

      {isExpanded ? (
        <View
          testID={`calendar-account-body-${account.id}`}
          style={[styles.accountBody, { borderTopColor: theme.colors.border }]}
        >
          {connections.map((conn, idx) => {
            const { swatch } = resolveCalendarHue(theme, conn.tone, 'blue');
            const isToggling = togglingSet.has(conn.id);
            return (
              <ListRow
                key={conn.id}
                testID={`calendar-connection-row-${conn.id}`}
                title={conn.calendarName}
                subtitle={conn.syncPending ? m.offlineEditQueued : undefined}
                divider={idx < connections.length - 1}
                leading={
                  <View
                    style={[styles.colorDot, { backgroundColor: swatch.fill }]}
                    accessible={false}
                  />
                }
                trailing={
                  <Switch
                    testID={`calendar-connection-switch-${conn.id}`}
                    value={conn.isEnabled}
                    disabled={
                      offline ||
                      !canManage ||
                      !onToggleConnection ||
                      isToggling ||
                      isDisconnecting
                    }
                    accessibilityLabel={conn.calendarName}
                    onValueChange={(enabled) =>
                      onToggleConnection?.(conn, enabled)
                    }
                  />
                }
              />
            );
          })}

          {canManage && onRequestDisconnect ? (
            <View
              style={{
                paddingHorizontal: theme.space['4'],
                paddingVertical: theme.space['2'],
              }}
            >
              <Button
                testID={`calendar-account-disconnect-${account.id}`}
                label={m.calendarConnectionsDisconnect}
                variant="ghost"
                icon="unlink-outline"
                loading={isDisconnecting}
                disabled={
                  offline ||
                  isDisconnecting ||
                  disconnectLocked ||
                  Boolean(account.disconnectPending)
                }
                onPress={onRequestDisconnect}
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  accountHeader: { flexDirection: 'row', alignItems: 'center' },
  providerIconCircle: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerMeta: { flexDirection: 'row', alignItems: 'center' },
  accountBody: { borderTopWidth: StyleSheet.hairlineWidth },
  colorDot: { width: 12, height: 12, borderRadius: 6 },
});
