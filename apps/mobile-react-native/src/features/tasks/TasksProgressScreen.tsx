import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  isAmbiguousAmount,
  normalizeAmountInput,
} from '../../logic/finance/decimal';
import { decimalStringToRational } from '../../logic/shared/money';
import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  EmptyState,
  Screen,
  ScreenStateGate,
  Section,
  Select,
  Sheet,
  Tabs,
  Text,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';

export type TasksProgressTab = 'entries' | 'goals' | 'leaderboard';

export interface TaskProgressMetric {
  id: string;
  name: string;
  unit?: string | null;
  aggregation: 'latest_total' | 'sum';
}

export interface TaskProgressEntry {
  id: string;
  metricName?: string | null;
  dateLabel: string;
  note?: string | null;
  valueLabel: string;
}

export interface TaskProgressGoal {
  id: string;
  name: string;
  progressLabel: string;
}

export interface TaskProgressLeaderboardGroup {
  id: string;
  boardName: string;
  members: readonly {
    id: string;
    rank: number;
    name?: string | null;
    valueLabel: string;
  }[];
}

export interface TaskProgressQuickLogPayload {
  metricId: string;
  value: number;
  mode: 'total' | 'delta';
  note: string | null;
}

export interface TasksProgressScreenProps {
  /** Account and workspace scope key; changing it closes sheets, drops drafts, and ignores late results. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  schemaAvailable?: boolean;
  metrics: readonly TaskProgressMetric[];
  entries: readonly TaskProgressEntry[];
  goals: readonly TaskProgressGoal[];
  leaderboards: readonly TaskProgressLeaderboardGroup[];
  canManage?: boolean;
  onQuickLog?: (payload: TaskProgressQuickLogPayload) => void | Promise<void>;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

interface QuickLogDraft {
  metricId: string;
  amount: string;
  note: string;
}

const MIN_ABS_SCALED_100 = 1n; // 0.01
const MAX_ABS_SCALED_100 = 99999999999999n; // 999999999999.99

export function parseBoundedAmount(raw: string, locale: Locale): number | null {
  const cleaned = raw.trim().replace(/\u2212/g, '-');
  if (cleaned.length === 0) return null;
  const unsigned =
    cleaned.startsWith('+') || cleaned.startsWith('-')
      ? cleaned.slice(1)
      : cleaned;
  if (unsigned.length === 0 || /[+\-*/]/.test(unsigned)) return null;

  const decimal = locale === 'vi' ? ',' : '.';
  const grouping = locale === 'vi' ? '.' : ',';
  const rawNormalized = normalizeAmountInput(cleaned, decimal, grouping);
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(rawNormalized)) return null;
  if (isAmbiguousAmount(rawNormalized, 2)) return null;

  const normalized = rawNormalized.startsWith('.')
    ? `0${rawNormalized}`
    : rawNormalized.startsWith('-.')
      ? `-0.${rawNormalized.slice(2)}`
      : rawNormalized.startsWith('+.')
        ? `+0.${rawNormalized.slice(2)}`
        : rawNormalized.endsWith('.')
          ? rawNormalized.slice(0, -1)
          : rawNormalized;
  const rational = decimalStringToRational(normalized);
  if (!rational) return null;

  const absNum = rational.num < 0n ? -rational.num : rational.num;
  const scaled = absNum * 100n;
  if (
    scaled < MIN_ABS_SCALED_100 * rational.den ||
    scaled > MAX_ABS_SCALED_100 * rational.den
  ) {
    return null;
  }

  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

export function TasksProgressScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  schemaAvailable = true,
  metrics,
  entries,
  goals,
  leaderboards,
  canManage = true,
  onQuickLog,
  onBack,
  onRetry,
  errorDescription,
}: TasksProgressScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [activeTab, setActiveTab] = useState<TasksProgressTab>('entries');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [amountError, setAmountError] = useState<string | null>(null);
  const [saveFailedLocked, setSaveFailedLocked] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;
  const prevScopeRef = useRef(scopeKey);
  const activeSaveScopeRef = useRef<string | null>(null);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    activeSaveScopeRef.current = null;
    setActiveTab('entries');
    setSheetOpen(false);
    setConfirmDiscardOpen(false);
    setAmountError(null);
    setSaveFailedLocked(false);
  }, [scopeKey]);

  useEffect(() => {
    if (!canManage || status === 'no-permission' || !schemaAvailable) {
      setSheetOpen(false);
      setConfirmDiscardOpen(false);
      setAmountError(null);
      setSaveFailedLocked(false);
    }
  }, [canManage, status, schemaAvailable]);

  const defaultDraft = useMemo<QuickLogDraft>(
    () => ({
      metricId: metrics[0]?.id ?? '',
      amount: '',
      note: '',
    }),
    [metrics]
  );

  const draft = useHydratedDraft({
    source: defaultDraft,
    ready: sheetOpen,
    identity: sheetOpen ? `${scopeKey}::quick-log` : `${scopeKey}::closed`,
  });
  const latestRef = useRef(draft.values);
  latestRef.current = draft.values;

  const saveLock = useSubmitLock({
    onError: () => {
      if (activeSaveScopeRef.current !== scopeKeyRef.current) return;
      setSaveFailedLocked(true);
    },
  });

  const tabs = useMemo(
    () => [
      { key: 'entries' as const, label: m.tasksProgress },
      { key: 'goals' as const, label: m.tasksProgressGoals },
      { key: 'leaderboard' as const, label: m.tasksProgressLeaderboard },
    ],
    [m]
  );

  const metricOptions = useMemo<readonly SelectOption<string>[]>(
    () => metrics.map((item) => ({ value: item.id, label: item.name })),
    [metrics]
  );

  const selectedMetric = useMemo(
    () => metrics.find((item) => item.id === draft.values.metricId) ?? null,
    [metrics, draft.values.metricId]
  );

  const selectedUnit = selectedMetric?.unit?.trim() || null;
  const amountLabel = selectedUnit
    ? `${m.tasksProgressAmount} (${selectedUnit})`
    : m.tasksProgressAmount;

  const fieldsLocked = saveLock.isLocked || saveFailedLocked;

  const handleCloseSheet = () => {
    if (saveLock.isLocked) return;
    if (draft.isDirty && !saveFailedLocked) {
      setConfirmDiscardOpen(true);
      return;
    }
    setSaveFailedLocked(false);
    setAmountError(null);
    setSheetOpen(false);
  };

  const handleSave = () => {
    if (!canManage || !onQuickLog || fieldsLocked) return;
    const submitted = latestRef.current;
    const metric = metrics.find((item) => item.id === submitted.metricId);
    const parsed = parseBoundedAmount(submitted.amount, locale);
    if (!metric || parsed === null) {
      setAmountError(m.tasksProgressInvalidAmount);
      return;
    }
    const submittedScope = scopeKey;
    activeSaveScopeRef.current = submittedScope;
    setAmountError(null);
    saveLock.run(async () => {
      await onQuickLog({
        metricId: metric.id,
        value: parsed,
        mode: metric.aggregation === 'latest_total' ? 'total' : 'delta',
        note: submitted.note.trim() || null,
      });
      if (scopeKeyRef.current !== submittedScope) return;
      if (latestRef.current === submitted) {
        draft.reset(defaultDraft);
        setSheetOpen(false);
      }
    });
  };

  const hasSavedContent =
    schemaAvailable &&
    (entries.length > 0 || goals.length > 0 || leaderboards.length > 0);

  const effectiveStatus: ScreenStatus =
    !schemaAvailable && status !== 'loading' && status !== 'no-permission'
      ? status === 'error' && !offline
        ? 'error'
        : 'ready'
      : status;

  return (
    <Screen title={m.tasksProgress} onBack={onBack} backLabel={m.navBack}>
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={hasSavedContent}
        errorBanner={errorBanner}
        emptyIcon="stats-chart-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: schemaAvailable
            ? m.tasksProgressEmpty
            : m.tasksProgressUnavailable,
          errorTitle: schemaAvailable
            ? m.tasksProgressLoadFailed
            : m.tasksProgressUnavailable,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {!schemaAvailable ? (
          <View style={styles.center}>
            <EmptyState
              icon="information-circle-outline"
              title={m.tasksProgressUnavailable}
              actionLabel={
                status === 'error' && onRetry ? m.commonRetry : undefined
              }
              onAction={status === 'error' ? onRetry : undefined}
            />
          </View>
        ) : (
          <ScrollView
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['3'],
              gap: theme.space['3'],
            }}
          >
            <Tabs<TasksProgressTab>
              testID="tasks-progress-tabs"
              value={activeTab}
              onChange={setActiveTab}
              items={tabs}
            />

            {activeTab === 'entries' &&
            canManage &&
            metrics.length > 0 &&
            onQuickLog ? (
              <Button
                testID="tasks-progress-quick-log"
                label={m.tasksProgressQuickLog}
                variant="primary"
                onPress={() => {
                  setSaveFailedLocked(false);
                  setAmountError(null);
                  setSheetOpen(true);
                }}
                fullWidth
              />
            ) : null}

            {activeTab === 'entries' ? (
              entries.length === 0 ? (
                <EmptyState icon="list-outline" title={m.tasksProgressEmpty} />
              ) : (
                entries.map((entry) => (
                  <Card key={entry.id} testID={`progress-entry-${entry.id}`}>
                    <View style={styles.rowBetween}>
                      <View style={styles.flex}>
                        <Text variant="ui-sm">
                          {entry.metricName ?? m.tasksProgress}
                        </Text>
                        <Text variant="small" tone="muted">
                          {entry.note
                            ? `${entry.dateLabel} · ${entry.note}`
                            : entry.dateLabel}
                        </Text>
                      </View>
                      <Text variant="numeric">{entry.valueLabel}</Text>
                    </View>
                  </Card>
                ))
              )
            ) : null}

            {activeTab === 'goals' ? (
              goals.length === 0 ? (
                <EmptyState icon="flag-outline" title={m.tasksProgressEmpty} />
              ) : (
                goals.map((goal) => (
                  <Card key={goal.id} testID={`progress-goal-${goal.id}`}>
                    <View style={{ gap: 4 }}>
                      <Text variant="ui-sm">{goal.name}</Text>
                      <Text variant="small" tone="muted">
                        {goal.progressLabel}
                      </Text>
                    </View>
                  </Card>
                ))
              )
            ) : null}

            {activeTab === 'leaderboard' ? (
              leaderboards.length === 0 ? (
                <EmptyState
                  icon="trophy-outline"
                  title={m.tasksProgressEmpty}
                />
              ) : (
                leaderboards.map((group) => (
                  <Section key={group.id} title={group.boardName}>
                    {group.members.length === 0 ? (
                      <EmptyState
                        icon="people-outline"
                        title={m.tasksProgressEmpty}
                      />
                    ) : (
                      <View style={{ gap: theme.space['2'] }}>
                        {group.members.map((member) => (
                          <Card
                            key={member.id}
                            testID={`progress-member-${member.id}`}
                          >
                            <View style={styles.rowBetween}>
                              <Text variant="ui-sm">
                                {`#${member.rank} ${member.name ?? m.tasksProgressMember}`}
                              </Text>
                              <Badge label={member.valueLabel} tone="blue" />
                            </View>
                          </Card>
                        ))}
                      </View>
                    )}
                  </Section>
                ))
              )
            ) : null}
          </ScrollView>
        )}
      </ScreenStateGate>

      <Sheet
        visible={sheetOpen}
        onClose={handleCloseSheet}
        dismissDisabled={saveLock.isLocked}
        title={m.tasksProgressQuickLog}
        closeLabel={m.commonClose}
        testID="tasks-progress-quick-log-sheet"
      >
        <View style={{ gap: theme.space['3'] }}>
          {saveFailedLocked ? (
            <Banner title={m.tasksProgressSaveFailed} tone="error" />
          ) : null}

          <Select<string>
            testID="tasks-progress-metric-select"
            label={m.tasksProgressMetric}
            placeholder={m.tasksProgressMetric}
            closeLabel={m.commonClose}
            disabled={fieldsLocked}
            value={draft.values.metricId || null}
            options={metricOptions}
            onChange={(next) => draft.updateField('metricId', next)}
          />

          <TextField
            testID="tasks-progress-amount-input"
            label={amountLabel}
            placeholder={m.tasksProgressAmountHint}
            keyboardType="numbers-and-punctuation"
            editable={!fieldsLocked}
            value={draft.values.amount}
            errorText={amountError ?? undefined}
            onChangeText={(next) => {
              setAmountError(null);
              draft.updateField('amount', next);
            }}
          />

          <TextField
            testID="tasks-progress-note-input"
            label={m.tasksProgressNote}
            placeholder={m.tasksProgressNoteHint}
            editable={!fieldsLocked}
            maxLength={2000}
            value={draft.values.note}
            onChangeText={(next) => draft.updateField('note', next)}
          />

          <Button
            testID="tasks-progress-save"
            label={m.commonSave}
            variant="primary"
            loading={saveLock.isLocked}
            disabled={fieldsLocked}
            onPress={handleSave}
            fullWidth
          />
        </View>
      </Sheet>

      <Dialog
        visible={confirmDiscardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          draft.reset(defaultDraft);
          setConfirmDiscardOpen(false);
          setAmountError(null);
          setSheetOpen(false);
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="tasks-progress-discard-dialog"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, justifyContent: 'center' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
});
