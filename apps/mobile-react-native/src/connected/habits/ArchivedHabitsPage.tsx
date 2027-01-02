import React, { useSyncExternalStore } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { habitToday } from '../../logic/habits';
import { parseTimestamp } from '../../logic/shared/timestamp';
import type { ArchivedHabitsController } from '../../state/archived-habits-controller';
import {
  Banner,
  Button,
  Card,
  Screen,
  ScreenStateGate,
  Text,
  useTheme,
} from '../../ui';
import { screenStatus } from '../requestMessages';
import { useBack } from '../shell/useBack';
import { useReload } from '../shell/useReload';
import { dayText } from './habitItems';
import { habitReadProblem, habitRestoreProblem } from './habitMessages';

export interface ArchivedHabitsPageProps {
  readonly archived: ArchivedHabitsController;
  /** Other people are in this workspace. */
  readonly shared: boolean;
  readonly timeZone: string;
  readonly locale: Locale;
  /** Leads to signing in when the server no longer accepts the session. */
  readonly watch: <T>(outcome: Promise<T>) => Promise<T>;
  readonly onClose: () => void;
}

/** Habits that were archived, each with a way back. */
export function ArchivedHabitsPage({
  archived,
  shared,
  timeZone,
  locale,
  watch,
  onClose,
}: ArchivedHabitsPageProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const { load, failure, habits, restoring, problem } = useSyncExternalStore(
    archived.subscribe,
    archived.getSnapshot
  );
  const { refreshing, refresh } = useReload(() => watch(archived.refresh()), {
    paused: restoring !== null,
  });
  useBack(onClose);
  const reason = failure ? habitReadProblem(failure, locale) : undefined;
  const status = screenStatus(load, failure, habits !== null);
  const notice = problem
    ? habitRestoreProblem(problem, locale)
    : habits && failure !== 'offline'
      ? reason
      : null;
  return (
    <Screen
      title={m.habitsArchivedTitle}
      onBack={onClose}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={
          status === 'ready' && habits?.length === 0 && !notice
            ? 'empty'
            : status
        }
        offline={failure === 'offline'}
        hasSavedContent={Boolean(habits?.length)}
        errorBanner={notice}
        emptyIcon="archive-outline"
        onRetry={() => {
          archived.dismissProblem();
          refresh();
        }}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.habitsArchivedEmpty,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: reason,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <FlatList
          data={habits ?? []}
          refreshing={refreshing}
          onRefresh={refresh}
          keyExtractor={({ id }) => id}
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
            gap: theme.space['2'],
          }}
          ListHeaderComponent={
            shared ? <Banner title={m.habitsRestoreForEveryone} /> : null
          }
          renderItem={({ item: { id, name, archivedAt } }) => {
            const now = archivedAt && parseTimestamp(archivedAt);
            return (
              <Card testID={`habit-archived-${id}`}>
                <View style={[styles.row, { gap: theme.space['2'] }]}>
                  <View style={styles.text}>
                    <Text variant="ui">{name}</Text>
                    {now ? (
                      <Text variant="small" tone="muted">
                        {formatMessage(m.habitsArchivedOn, {
                          date: dayText(habitToday({ now, timeZone }), locale),
                        })}
                      </Text>
                    ) : null}
                  </View>
                  <Button
                    label={m.habitsRestore}
                    accessibilityLabel={formatMessage(m.habitsRestoreNamed, {
                      name,
                    })}
                    variant="outline"
                    size="sm"
                    loading={restoring === id}
                    disabled={restoring !== null}
                    onPress={() => void watch(archived.restore(id))}
                    testID={`habit-restore-${id}`}
                  />
                </View>
              </Card>
            );
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  text: { flex: 1 },
});
