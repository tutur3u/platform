import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { formatMinorMoney } from '../../logic/shared/money';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  Checkbox,
  Dialog,
  EmptyState,
  IconButton,
  matchesSearchQuery,
  Screen,
  SearchField,
  Section,
  Text,
  useSubmitLock,
  useTheme,
} from '../../ui';
import type {
  GuestEntryRecord,
  GuestFinanceBalance,
  GuestProductKey,
} from './types';

export interface GuestProductListScreenProps {
  /** Scope identifier; changing it resets search and confirmation state. */
  scopeKey: string;
  product: GuestProductKey;
  entries: readonly GuestEntryRecord[];
  financeBalances?: readonly GuestFinanceBalance[];
  storageError?: string | null;
  locale?: Locale;
  onCreateEntry: () => void;
  onOpenEntry: (entry: GuestEntryRecord) => void;
  onToggleEntry?: (entryId: string) => void | Promise<void>;
  onStopTimer?: (entryId: string) => void | Promise<void>;
  onDeleteEntry?: (entryId: string) => void | Promise<void>;
  onBack?: () => void;
}

export function GuestProductListScreen(props: GuestProductListScreenProps) {
  return (
    <GuestProductListInner
      key={`${props.scopeKey}:${props.product}`}
      {...props}
    />
  );
}

function GuestProductListInner({
  product,
  entries,
  financeBalances = [],
  storageError = null,
  locale = 'en',
  onCreateEntry,
  onOpenEntry,
  onToggleEntry,
  onStopTimer,
  onDeleteEntry,
  onBack,
}: GuestProductListScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [searchQuery, setSearchQuery] = useState('');
  const [deleting, setDeleting] = useState<GuestEntryRecord | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const actionLock = useSubmitLock();

  const productTitles: Record<GuestProductKey, string> = {
    tasks: m.tasksTitle,
    notes: m.notesTitle,
    calendar: m.calendarTitle,
    habits: m.habitsTitle,
    finance: m.financeTitle,
    timer: m.timerTitle,
    documents: m.documentsTitle,
    contacts: m.contactsTitle,
    inventory: m.inventoryTitle,
    mail: m.guestMail,
  };

  const hasRunningTimer =
    product === 'timer' && entries.some((entry) => entry.isRunning);

  const filtered = useMemo(() => {
    if (searchQuery.trim().length === 0) return entries;
    return entries.filter((entry) =>
      matchesSearchQuery(
        `${entry.title} ${entry.details} ${entry.extra ?? ''}`,
        searchQuery
      )
    );
  }, [entries, searchQuery]);

  const subtitleFor = (entry: GuestEntryRecord): string => {
    const parts: string[] = [];
    if (product === 'timer' && entry.elapsedLabel)
      parts.push(entry.elapsedLabel);
    if (
      product === 'inventory' &&
      entry.quantity !== undefined &&
      entry.quantity !== null
    ) {
      parts.push(`${m.guestQuantity} · ${entry.quantity}`);
    }
    if (product === 'habits' && entry.habitDaysCount !== undefined) {
      parts.push(`${m.guestHabitDays} · ${entry.habitDaysCount}`);
    }
    if (
      product === 'finance' &&
      entry.amountMinor !== undefined &&
      entry.amountMinor !== null
    ) {
      parts.push(
        formatMinorMoney(entry.amountMinor, entry.currency ?? 'VND', {
          signed: true,
        })
      );
    }
    if (entry.extra) parts.push(entry.extra);
    if (entry.details.trim().length > 0) parts.push(entry.details.trim());
    if (product !== 'habits' && entry.dateLabel) parts.push(entry.dateLabel);
    return parts.join(' · ');
  };

  const runListMutation = (task: () => void | Promise<void>) => {
    setActionError(null);
    actionLock.run(async () => {
      try {
        await task();
      } catch {
        if (mountedRef.current) {
          setActionError(m.guestStorageError);
        }
      }
    });
  };

  return (
    <Screen
      title={productTitles[product]}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['3'],
          gap: theme.space['3'],
        }}
      >
        {storageError || actionError ? (
          <Banner
            testID="guest-product-error"
            title={storageError ?? actionError ?? ''}
            tone="error"
          />
        ) : null}

        {product === 'finance' && financeBalances.length > 0 ? (
          <Section title={m.financeNetBalance}>
            <View style={{ gap: theme.space['2'] }}>
              {financeBalances.map((balance) => (
                <Card
                  key={balance.currency}
                  testID={`guest-balance-${balance.currency}`}
                >
                  <View style={styles.rowBetween}>
                    <Text variant="ui-sm">{balance.currency}</Text>
                    <Text variant="numeric">
                      {formatMinorMoney(balance.minorTotal, balance.currency, {
                        signed: true,
                      })}
                    </Text>
                  </View>
                </Card>
              ))}
            </View>
          </Section>
        ) : null}

        {!hasRunningTimer ? (
          <Button
            testID="guest-product-create"
            label={product === 'timer' ? m.timerStart : m.commonCreate}
            variant="primary"
            disabled={actionLock.isLocked}
            onPress={onCreateEntry}
            fullWidth
          />
        ) : null}

        {entries.length > 0 ? (
          <SearchField
            testID="guest-product-search"
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={m.commonSearch}
            clearLabel={m.commonClearSearch}
          />
        ) : null}

        {filtered.length === 0 ? (
          <EmptyState
            icon="albums-outline"
            title={
              entries.length > 0
                ? m.commonNoSearchResults
                : productTitles[product]
            }
          />
        ) : (
          filtered.map((entry) => {
            const sub = subtitleFor(entry);
            return (
              <Card
                key={entry.id}
                testID={`guest-entry-${entry.id}`}
                disabled={actionLock.isLocked}
                onPress={() => onOpenEntry(entry)}
              >
                <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
                  {(product === 'tasks' || product === 'habits') &&
                  onToggleEntry ? (
                    <Checkbox
                      testID={`guest-entry-toggle-${entry.id}`}
                      checked={Boolean(
                        product === 'habits' ? entry.habitDoneToday : entry.done
                      )}
                      disabled={actionLock.isLocked}
                      accessibilityLabel={entry.title}
                      onChange={() =>
                        runListMutation(() => onToggleEntry(entry.id))
                      }
                    />
                  ) : null}
                  {product === 'timer' && entry.isRunning && onStopTimer ? (
                    <IconButton
                      testID={`guest-timer-stop-${entry.id}`}
                      icon="stop-circle-outline"
                      variant="destructive"
                      accessibilityLabel={m.timerStop}
                      disabled={actionLock.isLocked}
                      onPress={() =>
                        runListMutation(() => onStopTimer(entry.id))
                      }
                    />
                  ) : null}
                  <View style={styles.flex}>
                    <Text
                      variant="ui-sm"
                      numberOfLines={2}
                      strikeThrough={product === 'tasks' && Boolean(entry.done)}
                    >
                      {entry.title}
                    </Text>
                    {sub.length > 0 ? (
                      <Text variant="small" tone="muted" numberOfLines={2}>
                        {sub}
                      </Text>
                    ) : null}
                  </View>
                  {onDeleteEntry ? (
                    <IconButton
                      testID={`guest-entry-delete-${entry.id}`}
                      icon="trash-outline"
                      variant="ghost"
                      accessibilityLabel={m.commonDelete}
                      disabled={actionLock.isLocked}
                      onPress={() => {
                        setDeleteError(null);
                        setDeleting(entry);
                      }}
                    />
                  ) : null}
                </View>
              </Card>
            );
          })
        )}
      </ScrollView>

      <Dialog
        visible={deleting !== null}
        title={m.guestDelete}
        description={deleting?.title}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={actionLock.isLocked}
        onConfirm={() => {
          if (!deleting || !onDeleteEntry) return;
          const id = deleting.id;
          setDeleteError(null);
          actionLock.run(async () => {
            try {
              await onDeleteEntry(id);
              if (mountedRef.current) {
                setDeleting(null);
              }
            } catch {
              if (mountedRef.current) {
                setDeleteError(m.guestStorageError);
              }
            }
          });
        }}
        onCancel={() => {
          if (!actionLock.isLocked) {
            setDeleteError(null);
            setDeleting(null);
          }
        }}
        testID="guest-entry-delete-dialog"
      >
        {deleteError ? (
          <Banner
            testID="guest-entry-delete-error"
            title={deleteError}
            tone="error"
          />
        ) : null}
      </Dialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
