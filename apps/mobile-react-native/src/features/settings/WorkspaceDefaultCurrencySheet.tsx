import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  EmptyState,
  ListRow,
  matchesSearchQuery,
  normalizeSearchText,
  SearchField,
  Section,
  Sheet,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  extractErrorMessage,
  normalizeCurrencyCode,
  SUPPORTED_CURRENCIES,
  type SupportedCurrency,
  type WorkspaceDefaultCurrencySavePayload,
} from '../workspace/partsTypes';
import { WorkspaceSheetState } from '../workspace/WorkspaceSheetState';

export interface WorkspaceDefaultCurrencySheetProps {
  visible: boolean;
  /** Required account + workspace key; changing it resets selection, ignores late saves, and closes the sheet. */
  scopeKey: string;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  /** Mirrors Flutter `manage_workspace_settings` permission; editor appears only when granted. */
  canManageWorkspaceSettings?: boolean;
  workspaceId: string | null;
  initialCurrency: string | null;
  currencies?: readonly SupportedCurrency[];
  saving?: boolean;
  locale?: Locale;
  onSave: (
    payload: WorkspaceDefaultCurrencySavePayload
  ) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onRetry?: () => void;
  onClose: () => void;
}

export function WorkspaceDefaultCurrencySheet({
  visible,
  scopeKey,
  status = 'ready',
  offline = false,
  errorBanner,
  errorDescription,
  canManageWorkspaceSettings = false,
  workspaceId,
  initialCurrency,
  currencies = SUPPORTED_CURRENCIES,
  saving = false,
  locale = 'en',
  onSave,
  onSaveError,
  onRetry,
  onClose,
}: WorkspaceDefaultCurrencySheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const normalizedInitial = normalizeCurrencyCode(initialCurrency);
  const initialReady =
    canManageWorkspaceSettings &&
    visible &&
    status === 'ready' &&
    workspaceId !== null &&
    normalizedInitial.length > 0;
  const [retainedWorkspaceId, setRetainedWorkspaceId] = useState<string | null>(
    initialReady ? workspaceId : null
  );
  const [retainedInitialCurrency, setRetainedInitialCurrency] = useState(
    initialReady ? normalizedInitial : ''
  );
  const [selectedCurrency, setSelectedCurrency] = useState(normalizedInitial);
  const [staleScope, setStaleScope] = useState(false);
  const [query, setQuery] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const touchedRef = useRef(false);
  const staleScopeRef = useRef(false);
  const retainedWorkspaceIdRef = useRef<string | null>(retainedWorkspaceId);
  const requestTokenRef = useRef(0);
  const mountedRef = useRef(true);
  const prevScopeRef = useRef(scopeKey);
  const prevVisibleRef = useRef(visible);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const scopeChanged = prevScopeRef.current !== scopeKey;
    const prevActiveId = retainedWorkspaceIdRef.current;
    const switchedToDifferentWorkspace =
      !scopeChanged &&
      workspaceId !== null &&
      prevActiveId !== null &&
      workspaceId !== prevActiveId;
    const wasVisible = prevVisibleRef.current;

    prevScopeRef.current = scopeKey;
    prevVisibleRef.current = visible;

    if (scopeChanged || switchedToDifferentWorkspace) {
      const isStaleSameRecord =
        scopeChanged && workspaceId !== null && workspaceId === prevActiveId;
      requestTokenRef.current += 1;
      touchedRef.current = false;
      staleScopeRef.current = isStaleSameRecord;
      setStaleScope(isStaleSameRecord);
      const nextRetainedId =
        isStaleSameRecord ||
        !canManageWorkspaceSettings ||
        !visible ||
        status !== 'ready' ||
        normalizedInitial.length === 0
          ? null
          : workspaceId;
      const nextRetainedCurrency =
        nextRetainedId !== null ? normalizedInitial : '';
      retainedWorkspaceIdRef.current = nextRetainedId;
      setRetainedWorkspaceId(nextRetainedId);
      setRetainedInitialCurrency(nextRetainedCurrency);
      setSelectedCurrency(nextRetainedCurrency);
      setQuery('');
      setSubmitError(null);
      setConfirmDiscard(false);
      if (wasVisible && visible) {
        onCloseRef.current();
      }
      return;
    }

    if (visible !== wasVisible) {
      requestTokenRef.current += 1;
      touchedRef.current = false;
      staleScopeRef.current = false;
      setStaleScope(false);
      const nextRetainedId =
        visible &&
        canManageWorkspaceSettings &&
        status === 'ready' &&
        workspaceId !== null &&
        normalizedInitial.length > 0
          ? workspaceId
          : null;
      const nextRetainedCurrency =
        nextRetainedId !== null ? normalizedInitial : '';
      retainedWorkspaceIdRef.current = nextRetainedId;
      setRetainedWorkspaceId(nextRetainedId);
      setRetainedInitialCurrency(nextRetainedCurrency);
      setSelectedCurrency(nextRetainedCurrency);
      setQuery('');
      setSubmitError(null);
      setConfirmDiscard(false);
      return;
    }

    if (!canManageWorkspaceSettings) {
      retainedWorkspaceIdRef.current = null;
      setRetainedWorkspaceId(null);
      setRetainedInitialCurrency('');
      return;
    }

    if (!visible || staleScopeRef.current) return;

    // Transient reload passing null keeps the open sheet and touched selection intact.
    if (workspaceId === null || normalizedInitial.length === 0) return;

    if (status !== 'ready') return;

    const isHydratingFromEmpty = retainedWorkspaceIdRef.current === null;
    retainedWorkspaceIdRef.current = workspaceId;
    setRetainedWorkspaceId(workspaceId);
    setRetainedInitialCurrency(normalizedInitial);

    if (isHydratingFromEmpty || !touchedRef.current) {
      setSelectedCurrency(normalizedInitial);
    }
  }, [
    scopeKey,
    workspaceId,
    visible,
    status,
    canManageWorkspaceSettings,
    normalizedInitial,
  ]);

  const readyIncoming =
    status === 'ready' && workspaceId !== null && normalizedInitial.length > 0;
  const effectiveWorkspaceId = staleScope
    ? null
    : readyIncoming
      ? workspaceId
      : retainedWorkspaceId;
  const effectiveInitial = staleScope
    ? ''
    : readyIncoming
      ? normalizedInitial
      : retainedInitialCurrency;

  const effectiveStatus: ScreenStatus = !canManageWorkspaceSettings
    ? 'no-permission'
    : effectiveWorkspaceId !== null &&
        effectiveInitial.length > 0 &&
        !staleScope
      ? 'ready'
      : status === 'ready'
        ? 'empty'
        : status;

  const canEdit =
    canManageWorkspaceSettings &&
    effectiveStatus === 'ready' &&
    effectiveWorkspaceId !== null;

  const isDirty =
    canEdit &&
    selectedCurrency.length > 0 &&
    selectedCurrency !== effectiveInitial;

  const { isLocked, run } = useSubmitLock({
    locked: saving,
    onError: onSaveError,
  });

  const handleRequestClose = useCallback(() => {
    if (isLocked) return;
    if (confirmDiscard) {
      setConfirmDiscard(false);
      return;
    }
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }, [isLocked, confirmDiscard, isDirty, onClose]);

  useEffect(() => {
    if (!visible) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        handleRequestClose();
        return true;
      }
    );
    return () => subscription.remove();
  }, [visible, handleRequestClose]);

  const allCurrencies = useMemo<readonly SupportedCurrency[]>(() => {
    if (
      effectiveInitial.length === 0 ||
      currencies.some((item) => item.code === effectiveInitial)
    ) {
      return currencies;
    }
    return [{ code: effectiveInitial, name: effectiveInitial }, ...currencies];
  }, [currencies, effectiveInitial]);

  const normalizedQuery = normalizeSearchText(query);
  const filteredCurrencies = useMemo(
    () =>
      normalizedQuery
        ? allCurrencies.filter((item) =>
            matchesSearchQuery([item.code, item.name], query)
          )
        : allCurrencies,
    [allCurrencies, normalizedQuery, query]
  );

  const handleSave = () => {
    if (!canEdit || !effectiveWorkspaceId || !selectedCurrency || isLocked) {
      return;
    }
    setSubmitError(null);

    const token = requestTokenRef.current;
    const payload: WorkspaceDefaultCurrencySavePayload = {
      workspaceId: effectiveWorkspaceId,
      currency: selectedCurrency,
    };

    run(async () => {
      try {
        await onSave(payload);
        if (!mountedRef.current || requestTokenRef.current !== token) return;
        onClose();
      } catch (error: unknown) {
        if (!mountedRef.current || requestTokenRef.current !== token) return;
        setSubmitError(extractErrorMessage(error, m.commonSomethingWentWrong));
        throw error;
      }
    });
  };

  return (
    <>
      <Sheet
        visible={visible}
        onClose={handleRequestClose}
        title={m.settingsWorkspaceDefaultCurrencyTitle}
        closeLabel={m.commonClose}
        dismissDisabled={isLocked}
        testID="workspace-currency-sheet"
        footer={
          canEdit ? (
            <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
              <Button
                testID="workspace-currency-cancel"
                label={m.commonCancel}
                variant="outline"
                disabled={isLocked}
                onPress={handleRequestClose}
                style={styles.flex}
              />
              <Button
                testID="workspace-currency-save"
                label={m.settingsWorkspaceRolesSave}
                variant="primary"
                loading={isLocked}
                disabled={isLocked || selectedCurrency.length === 0}
                onPress={handleSave}
                style={styles.flex}
              />
            </View>
          ) : undefined
        }
      >
        {effectiveStatus !== 'ready' ? (
          <WorkspaceSheetState
            status={effectiveStatus}
            offline={offline}
            locale={locale}
            emptyIcon="cash-outline"
            emptyTitle={m.settingsNoWorkspaceSelected}
            errorTitle={m.commonSomethingWentWrong}
            errorDescription={errorDescription}
            skeletonCount={4}
            onRetry={onRetry}
            testIDPrefix="workspace-currency"
          />
        ) : (
          <View style={{ gap: theme.space['3'] }}>
            <Text variant="body-sm" tone="muted">
              {m.settingsWorkspaceDefaultCurrencyDescription}
            </Text>

            {offline ? (
              <Banner
                testID="workspace-currency-offline-banner"
                tone="offline"
                title={m.screenOfflineTitle}
                description={m.screenOfflineDescription}
              />
            ) : null}

            {(submitError ?? errorBanner) ? (
              <Banner
                testID="workspace-currency-error-banner"
                tone="error"
                title={submitError ?? errorBanner ?? m.commonSomethingWentWrong}
              />
            ) : null}

            <SearchField
              testID="workspace-currency-search"
              value={query}
              onChangeText={setQuery}
              placeholder={m.financeWalletSearchCurrency}
              clearLabel={m.commonClearSearch}
            />

            {filteredCurrencies.length === 0 ? (
              <EmptyState
                testID="workspace-currency-no-results"
                icon="search-outline"
                title={m.commonNoSearchResults}
                actionLabel={m.commonClearSearch}
                onAction={() => setQuery('')}
              />
            ) : (
              <Section title={m.settingsWorkspaceDefaultCurrencyField}>
                {filteredCurrencies.map((item, index) => {
                  const isSelected = item.code === selectedCurrency;
                  return (
                    <ListRow
                      key={item.code}
                      testID={`workspace-currency-option-${item.code}`}
                      title={item.code}
                      subtitle={item.name}
                      selected={isSelected}
                      disabled={isLocked}
                      divider={index < filteredCurrencies.length - 1}
                      trailing={
                        isSelected ? (
                          <Ionicons
                            name="checkmark"
                            size={18}
                            color={theme.colors.primary}
                            accessible={false}
                            importantForAccessibility="no"
                          />
                        ) : undefined
                      }
                      onPress={() => {
                        touchedRef.current = true;
                        setSelectedCurrency(item.code);
                        if (submitError) setSubmitError(null);
                      }}
                    />
                  );
                })}
              </Section>
            )}
          </View>
        )}
      </Sheet>

      <Dialog
        testID="workspace-currency-discard-dialog"
        visible={visible && canEdit && confirmDiscard}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
