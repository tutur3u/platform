import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  IconButton,
  ListRow,
  Section,
  useSubmitLock,
  useTheme,
} from '../../ui';
import type { TimezoneSettingsState } from './restTypes';
import { SUPPORTED_TIMEZONES } from './supportedTimezones';
import {
  formatTimezoneRateLimitMessage,
  parseRetryAtMs,
  resolveTimezoneRowDisplay,
} from './timezoneLogic';
import { TimezonePickerSheet } from './TimezonePickerSheet';

export interface TimezoneSettingsRowsProps {
  /** Account + workspace key; changing it closes pickers, clears pending picks/errors, and ignores late saves. */
  scopeKey: string;
  timezone: TimezoneSettingsState;
  hasWorkspace: boolean;
  /** Maps to `manage_workspace_settings` (or workspace admin/creator). Read-only when false. */
  canManageWorkspaceTimezone?: boolean;
  timezones?: readonly string[];
  now?: Date;
  locale?: Locale;
  onSavePersonalTimezone?: (zone: string) => void | Promise<void>;
  onSaveWorkspaceTimezone?: (zone: string) => void | Promise<void>;
  onRetryTimezone?: () => void | Promise<void>;
}

interface LocalSaveFailure {
  readonly workspace: boolean;
  readonly zone: string;
  readonly message: string;
}

export function TimezoneSettingsRows({
  scopeKey,
  timezone,
  hasWorkspace,
  canManageWorkspaceTimezone = false,
  timezones = SUPPORTED_TIMEZONES,
  now,
  locale = 'en',
  onSavePersonalTimezone,
  onSaveWorkspaceTimezone,
  onRetryTimezone,
}: TimezoneSettingsRowsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [pickerTarget, setPickerTarget] = useState<
    'personal' | 'workspace' | null
  >(null);
  const [pendingZone, setPendingZone] = useState<{
    readonly workspace: boolean;
    readonly zone: string;
  } | null>(null);
  const [localFailure, setLocalFailure] = useState<LocalSaveFailure | null>(
    null
  );

  const retryAtMs = useMemo(
    () => parseRetryAtMs(timezone.retryAt),
    [timezone.retryAt]
  );
  const [coolingDown, setCoolingDown] = useState<boolean>(() => {
    if (retryAtMs === null) return false;
    return retryAtMs > (now ? now.getTime() : Date.now());
  });

  const prevScopeRef = useRef(scopeKey);
  const generationRef = useRef(0);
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
    setPickerTarget(null);
    setPendingZone(null);
    setLocalFailure(null);
  }, [scopeKey]);

  useEffect(() => {
    if (!canManageWorkspaceTimezone && pickerTarget === 'workspace') {
      generationRef.current += 1;
      setPickerTarget(null);
      setPendingZone((prev) => (prev?.workspace ? null : prev));
    }
  }, [canManageWorkspaceTimezone, pickerTarget]);

  useEffect(() => {
    if (retryAtMs === null) {
      setCoolingDown(false);
      return;
    }
    const currentMs = now ? now.getTime() : Date.now();
    const remaining = retryAtMs - currentMs;
    if (remaining <= 0) {
      setCoolingDown(false);
      return;
    }
    setCoolingDown(true);
    const timer = setTimeout(() => {
      if (mountedRef.current) {
        setCoolingDown(false);
      }
    }, remaining);
    return () => clearTimeout(timer);
  }, [now, retryAtMs]);

  const saveLock = useSubmitLock();
  const isBusy = saveLock.isLocked || Boolean(timezone.saving);

  const effectiveState = useMemo<TimezoneSettingsState>(() => {
    if (!pendingZone) return timezone;
    return pendingZone.workspace
      ? { ...timezone, workspace: pendingZone.zone, saving: true }
      : { ...timezone, personal: pendingZone.zone, saving: true };
  }, [pendingZone, timezone]);

  const commitTimezone = useCallback(
    (zone: string, workspace: boolean) => {
      if (coolingDown || isBusy) return;
      if (workspace && !canManageWorkspaceTimezone) return;
      const saver = workspace
        ? onSaveWorkspaceTimezone
        : onSavePersonalTimezone;
      if (!saver) return;

      const currentSaved = workspace ? timezone.workspace : timezone.personal;
      if (
        zone === currentSaved &&
        localFailure?.workspace !== workspace &&
        !(timezone.failed && timezone.failedSaveZone === zone)
      ) {
        setPickerTarget(null);
        return;
      }

      saveLock.run(async () => {
        const generation = ++generationRef.current;
        setLocalFailure(null);
        setPendingZone({ workspace, zone });
        try {
          await saver(zone);
          if (mountedRef.current && generationRef.current === generation) {
            setPendingZone(null);
            setPickerTarget(null);
          }
        } catch {
          if (mountedRef.current && generationRef.current === generation) {
            // Revert to the server-confirmed timezone on save failure.
            setPendingZone(null);
            setLocalFailure({
              workspace,
              zone,
              message: m.settingsTimezoneError,
            });
          }
        }
      });
    },
    [
      canManageWorkspaceTimezone,
      coolingDown,
      isBusy,
      localFailure,
      m.settingsTimezoneError,
      onSavePersonalTimezone,
      onSaveWorkspaceTimezone,
      saveLock,
      timezone.failed,
      timezone.failedSaveZone,
      timezone.personal,
      timezone.workspace,
    ]
  );

  const handleRetryRow = useCallback(
    (workspace: boolean) => {
      if (coolingDown || isBusy || timezone.loading) return;
      if (localFailure && localFailure.workspace === workspace) {
        commitTimezone(localFailure.zone, workspace);
        return;
      }
      if (
        timezone.failedSaveZone &&
        Boolean(timezone.failedSaveWorkspace) === workspace
      ) {
        commitTimezone(timezone.failedSaveZone, workspace);
        return;
      }
      if (onRetryTimezone) {
        saveLock.run(async () => {
          await onRetryTimezone();
        });
      }
    },
    [
      commitTimezone,
      coolingDown,
      isBusy,
      localFailure,
      onRetryTimezone,
      saveLock,
      timezone.failedSaveWorkspace,
      timezone.failedSaveZone,
      timezone.loading,
    ]
  );

  const buildRowSubtitle = (workspace: boolean): string | undefined => {
    if (localFailure && localFailure.workspace === workspace) {
      return localFailure.message;
    }
    const isRateLimited =
      coolingDown || (timezone.failed && timezone.diagnostics?.status === 429);
    if (isRateLimited) {
      return formatTimezoneRateLimitMessage(timezone.diagnostics, {
        coolingDown,
        locale,
      });
    }
    if (timezone.failed) {
      if (timezone.errorCode === 'NATIVE_INTEGRITY_REQUIRED') {
        return m.settingsNativeVerificationFailed;
      }
      if (timezone.errorMessage && timezone.errorMessage.trim().length > 0) {
        return `${m.settingsTimezoneError}\n${timezone.errorMessage.trim()}`;
      }
      return m.settingsTimezoneError;
    }
    if (timezone.isFromCache) {
      return m.settingsDataStatusCached;
    }
    return undefined;
  };

  const renderTimezoneRow = (workspace: boolean, divider: boolean) => {
    const display = resolveTimezoneRowDisplay(effectiveState, {
      workspace,
      locale,
      at: now,
    });
    const loaded = workspace
      ? Boolean(timezone.workspaceLoaded)
      : Boolean(timezone.personalLoaded);
    const canEdit = workspace
      ? canManageWorkspaceTimezone && Boolean(onSaveWorkspaceTimezone)
      : Boolean(onSavePersonalTimezone);

    const hasRowError =
      (localFailure !== null && localFailure.workspace === workspace) ||
      (Boolean(timezone.failed) &&
        (!timezone.failedSaveZone ||
          Boolean(timezone.failedSaveWorkspace) === workspace));

    const canTapToReload =
      !loaded && Boolean(timezone.failed) && Boolean(onRetryTimezone);
    const canOpenPicker = loaded && canEdit && !coolingDown && !isBusy;
    const isBlocked =
      coolingDown ||
      isBusy ||
      (Boolean(timezone.loading) && !loaded) ||
      (!timezone.resolved && !timezone.failed && !loaded);

    const onPress = isBlocked
      ? undefined
      : canTapToReload
        ? () => handleRetryRow(workspace)
        : canOpenPicker
          ? () => {
              setPickerTarget(workspace ? 'workspace' : 'personal');
            }
          : undefined;

    const trailing = (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme.space['1'],
        }}
      >
        {display.badge ? (
          <Badge
            testID={
              workspace
                ? 'workspace-timezone-auto-badge'
                : 'personal-timezone-auto-badge'
            }
            label={display.badge}
            tone="neutral"
            calm
          />
        ) : null}
        {hasRowError ? (
          <IconButton
            testID={
              workspace ? 'timezone-retry-workspace' : 'timezone-retry-personal'
            }
            icon="refresh-outline"
            accessibilityLabel={m.settingsTimezoneRetry}
            disabled={coolingDown || Boolean(timezone.loading) || isBusy}
            onPress={() => handleRetryRow(workspace)}
          />
        ) : null}
      </View>
    );

    return (
      <ListRow
        testID={
          workspace
            ? 'settings-workspace-timezone-row'
            : 'settings-personal-timezone-row'
        }
        title={workspace ? m.settingsWorkspaceTimezone : m.settingsTimezone}
        subtitle={buildRowSubtitle(workspace)}
        value={display.value}
        leadingIcon="earth-outline"
        showChevron={!workspace || canManageWorkspaceTimezone}
        disabled={workspace && !canManageWorkspaceTimezone ? false : isBlocked}
        divider={divider}
        trailing={display.badge || hasRowError ? trailing : undefined}
        onPress={onPress}
      />
    );
  };

  const pickerIsWorkspace = pickerTarget === 'workspace';
  const pickerSelected = pickerIsWorkspace
    ? effectiveState.workspace
    : effectiveState.personal;
  const pickerAutomaticZone = pickerIsWorkspace
    ? timezone.device
    : timezone.workspace !== 'auto'
      ? timezone.workspace
      : timezone.device;

  return (
    <>
      <Section title={m.settingsTimeZoneGroup}>
        {renderTimezoneRow(false, hasWorkspace)}
        {hasWorkspace ? renderTimezoneRow(true, false) : null}
      </Section>

      <TimezonePickerSheet
        scopeKey={scopeKey}
        visible={pickerTarget !== null}
        workspace={pickerIsWorkspace}
        selected={pickerSelected}
        automaticZone={pickerAutomaticZone}
        timezones={timezones}
        now={now}
        saving={isBusy}
        errorBanner={
          localFailure && localFailure.workspace === pickerIsWorkspace
            ? localFailure.message
            : null
        }
        locale={locale}
        onSelect={(zone) => commitTimezone(zone, pickerIsWorkspace)}
        onClose={() => {
          if (!isBusy) {
            setPickerTarget(null);
          }
        }}
      />
    </>
  );
}
