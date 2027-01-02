import { type ReactElement, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  type RefreshControlProps,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Button, Icon, Text, useTheme } from 'react-native-paper';
import type { ApiFailure } from '../data/parent-api';
import { useStrings } from '../l10n/context';
import type { StringKey } from '../l10n/strings';
import type { IconName } from './icon';

export type Refresher = ReactElement<RefreshControlProps>;

/** Pull-to-refresh that spins only for a pull, not for other loads. */
export function useRefresher(onRefresh: () => Promise<void>): Refresher {
  const [pulling, setPulling] = useState(false);
  const { colors } = useTheme();
  return (
    <RefreshControl
      refreshing={pulling}
      tintColor={colors.primary}
      colors={[colors.primary]}
      onRefresh={() => {
        setPulling(true);
        void onRefresh().finally(() => setPulling(false));
      }}
    />
  );
}

const failureKeys: Record<ApiFailure, StringKey> = {
  offline: 'offline',
  unauthenticated: 'sessionExpired',
  forbidden: 'forbidden',
  notFound: 'notFound',
  rateLimited: 'rateLimited',
  invalidRequest: 'invalidRequest',
  changed: 'loadFailed',
  unavailable: 'unavailable',
  malformed: 'loadFailed',
};

/**
 * Centered message with an icon and optional actions, scrollable so
 * pull-to-refresh and large text keep working.
 */
export function MessageView(props: {
  icon: IconName;
  title: string;
  body?: string;
  onRetry?: () => void;
  onSignOut?: () => void;
  refresher: Refresher;
}) {
  const { t } = useStrings();
  const { colors } = useTheme();
  return (
    <ScrollView
      contentContainerStyle={styles.message}
      refreshControl={props.refresher}
      alwaysBounceVertical
    >
      <Icon source={props.icon} size={48} color={colors.primary} />
      <Text variant="titleMedium" style={styles.title}>
        {props.title}
      </Text>
      {props.body ? (
        <Text variant="bodyMedium" style={styles.body}>
          {props.body}
        </Text>
      ) : null}
      {props.onRetry ? (
        <Button
          mode="outlined"
          icon="refresh"
          accessibilityLabel={t('retry')}
          onPress={props.onRetry}
          style={styles.action}
        >
          {t('retry')}
        </Button>
      ) : null}
      {props.onSignOut ? (
        <Button onPress={props.onSignOut}>{t('signOut')}</Button>
      ) : null}
    </ScrollView>
  );
}

export function ErrorView(props: {
  failure: ApiFailure | null;
  onRetry: () => void;
  onSignOut: () => void;
  refresher: Refresher;
}) {
  const { t } = useStrings();
  const { failure } = props;
  const accessIssue = failure === 'forbidden' || failure === 'invalidRequest';
  return (
    <MessageView
      icon={failure === 'offline' ? 'cloud-off' : 'error-outline'}
      title={t(failure ? failureKeys[failure] : 'loadFailed')}
      body={accessIssue ? t('retryAccess') : undefined}
      onRetry={props.onRetry}
      onSignOut={accessIssue ? props.onSignOut : undefined}
      refresher={props.refresher}
    />
  );
}

/** Shown while the stored session is read. */
export function LoadingView() {
  const { t } = useStrings();
  const { colors } = useTheme();
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      aria-label={t('loading')}
      style={[styles.loading, { backgroundColor: colors.background }]}
    >
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}

/** Fixed-geometry placeholder rows for a cold load. */
export function SkeletonList({ refresher }: { refresher: Refresher }) {
  const { t } = useStrings();
  const { colors } = useTheme();
  const line = colors.elevation.level5;
  return (
    <ScrollView
      testID="skeleton"
      contentContainerStyle={styles.fill}
      refreshControl={refresher}
    >
      <View
        accessible
        accessibilityRole="progressbar"
        aria-label={t('loading')}
        accessibilityState={{ busy: true }}
      >
        {[0, 1, 2, 3].map((row) => (
          <View
            key={row}
            style={[styles.row, { borderBottomColor: colors.outlineVariant }]}
          >
            <View style={[styles.long, { backgroundColor: line }]} />
            <View style={[styles.short, { backgroundColor: line }]} />
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  message: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  title: { marginTop: 16, textAlign: 'center' },
  body: { marginTop: 8, textAlign: 'center' },
  action: { marginTop: 20 },
  fill: { flexGrow: 1 },
  loading: { flex: 1, justifyContent: 'center' },
  row: {
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 20,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  long: { width: '64%', height: 14 },
  short: { width: '40%', height: 12 },
});
