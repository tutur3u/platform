import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ScrollView, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  Switch,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type { SettingsExperimentItem } from './restTypes';

export interface ExperimentsSettingsScreenProps {
  /** Account + workspace key; changing it clears pending toggles and errors and ignores late saves. */
  scopeKey: string;
  status: ScreenStatus;
  entries: readonly SettingsExperimentItem[];
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  onToggleExperiment?: (
    experimentId: string,
    enabled: boolean
  ) => void | Promise<void>;
  onRetry?: () => void;
  onBack?: () => void;
  errorDescription?: string;
}

export function ExperimentsSettingsScreen({
  scopeKey,
  status,
  entries,
  offline = false,
  errorBanner,
  locale = 'en',
  onToggleExperiment,
  onRetry,
  onBack,
  errorDescription,
}: ExperimentsSettingsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [pendingById, setPendingById] = useState<
    Readonly<Record<string, boolean>>
  >({});
  const [savingIds, setSavingIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [errorById, setErrorById] = useState<Readonly<Record<string, string>>>(
    {}
  );

  const prevScopeRef = useRef(scopeKey);
  const generationRef = useRef(0);
  const inFlightRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    generationRef.current += 1;
    inFlightRef.current.clear();
    setPendingById({});
    setSavingIds(new Set());
    setErrorById({});
  }, [scopeKey]);

  const visibleEntries = useMemo(
    () => entries.filter((entry) => entry.visible !== false),
    [entries]
  );

  const handleToggle = useCallback(
    (entry: SettingsExperimentItem, nextEnabled: boolean) => {
      if (!onToggleExperiment) return;
      if (inFlightRef.current.has(entry.id)) return;

      // Turning an experiment off always works, even when offline or when turning on is restricted.
      if (nextEnabled && (offline || entry.canEnable === false)) {
        return;
      }

      const generation = generationRef.current;
      inFlightRef.current.add(entry.id);
      setSavingIds((prev) => {
        const next = new Set(prev);
        next.add(entry.id);
        return next;
      });
      setPendingById((prev) => ({ ...prev, [entry.id]: nextEnabled }));
      setErrorById((prev) => {
        if (!(entry.id in prev)) return prev;
        const copy = { ...prev };
        delete copy[entry.id];
        return copy;
      });

      Promise.resolve()
        .then(() => onToggleExperiment(entry.id, nextEnabled))
        .then(
          () => {
            if (!mountedRef.current || generationRef.current !== generation) {
              return;
            }
            setPendingById((prev) => {
              const copy = { ...prev };
              delete copy[entry.id];
              return copy;
            });
          },
          () => {
            if (!mountedRef.current || generationRef.current !== generation) {
              return;
            }
            // Revert to the confirmed server/phone state on save failure.
            setPendingById((prev) => {
              const copy = { ...prev };
              delete copy[entry.id];
              return copy;
            });
            setErrorById((prev) => ({
              ...prev,
              [entry.id]: m.settingsExperimentsSaveError,
            }));
          }
        )
        .finally(() => {
          if (generationRef.current !== generation) return;
          inFlightRef.current.delete(entry.id);
          if (!mountedRef.current) return;
          setSavingIds((prev) => {
            const next = new Set(prev);
            next.delete(entry.id);
            return next;
          });
        });
    },
    [m.settingsExperimentsSaveError, offline, onToggleExperiment]
  );

  const effectiveStatus: ScreenStatus =
    status === 'ready' && visibleEntries.length === 0 ? 'empty' : status;

  return (
    <Screen
      testID="experiments-settings-screen"
      title={m.settingsExperimentsTitle}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={visibleEntries.length > 0}
        errorBanner={errorBanner}
        emptyIcon="flask-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.settingsExperimentsEmptyTitle,
          emptyDescription: m.settingsExperimentsEmptyDescription,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          key={scopeKey}
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['4'],
          }}
        >
          <Banner
            testID="experiments-may-change-banner"
            tone="info"
            title={m.settingsExperimentsMayChangeTitle}
            description={m.settingsExperimentsMayChangeDescription}
          />

          <Text variant="body-sm" tone="muted">
            {m.settingsExperimentsSubtitle}
          </Text>

          <Section>
            {visibleEntries.map((entry, index) => {
              const displayedEnabled =
                entry.id in pendingById
                  ? pendingById[entry.id]!
                  : entry.enabled;
              const isSaving = savingIds.has(entry.id);
              const entryError = errorById[entry.id];

              const canTurnOn =
                Boolean(onToggleExperiment) &&
                !isSaving &&
                !offline &&
                entry.canEnable !== false;
              const canTurnOff = Boolean(onToggleExperiment) && !isSaving;
              const switchDisabled = displayedEnabled
                ? !canTurnOff
                : !canTurnOn;

              const subtitle = entryError
                ? `${entry.description}\n${entryError}`
                : !displayedEnabled && (offline || entry.canEnable === false)
                  ? `${entry.description}\n${m.settingsExperimentsEnableUnavailable}`
                  : entry.description;

              return (
                <ListRow
                  key={entry.id}
                  testID={`settings-experiment-${entry.id}`}
                  title={entry.title}
                  subtitle={subtitle}
                  leadingIcon={entry.icon ?? 'flask-outline'}
                  leadingTone={entryError ? 'destructive' : 'purple'}
                  divider={index < visibleEntries.length - 1}
                  trailing={
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: theme.space['2'],
                      }}
                    >
                      <Badge
                        label={entry.badge ?? m.settingsExperimentsBadge}
                        tone="purple"
                        calm
                      />
                      <Switch
                        testID={`settings-experiment-switch-${entry.id}`}
                        value={displayedEnabled}
                        disabled={switchDisabled}
                        accessibilityLabel={entry.title}
                        onValueChange={(next) => handleToggle(entry, next)}
                      />
                    </View>
                  }
                />
              );
            })}
          </Section>
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}
