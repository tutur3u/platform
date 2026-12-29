import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Banner,
  EmptyState,
  ListRow,
  matchesSearchQuery,
  normalizeSearchText,
  SearchField,
  Section,
  Sheet,
  Switch,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  extractErrorMessage,
  type WorkspaceVisibilityItem,
} from './partsTypes';
import { WorkspaceSheetState } from './WorkspaceSheetState';

export interface WorkspaceVisibilitySheetProps {
  visible: boolean;
  /** Required account + workspace key; changing it clears search, optimistic state, and closes the sheet. */
  scopeKey: string;
  status?: ScreenStatus;
  offline?: boolean;
  /** Mirrors Flutter authenticated actor guard; visibility controls appear only when granted. */
  canManageVisibility?: boolean;
  workspaces: readonly WorkspaceVisibilityItem[];
  /** Authoritative hidden workspace IDs from the server. */
  hiddenWorkspaceIds: readonly string[];
  currentWorkspaceId?: string | null;
  /** Matches Flutter `visibilityResolved`; when false, toggles stay disabled (and loading shows skeleton). */
  visibilityResolved?: boolean;
  visibilityError?: string | null;
  pendingWorkspaceIds?: readonly string[];
  errorDescription?: string;
  locale?: Locale;
  onToggleWorkspaceHidden: (
    workspaceId: string,
    hidden: boolean
  ) => void | Promise<void>;
  onSelectRestoredWorkspace?: (
    workspace: WorkspaceVisibilityItem
  ) => void | Promise<void>;
  onNotice?: (message: string) => void;
  onRetry?: () => void;
  onClose: () => void;
}

export function WorkspaceVisibilitySheet({
  visible,
  scopeKey,
  status = 'ready',
  offline = false,
  canManageVisibility = false,
  workspaces,
  hiddenWorkspaceIds,
  currentWorkspaceId = null,
  visibilityResolved = true,
  visibilityError = null,
  pendingWorkspaceIds = [],
  errorDescription,
  locale = 'en',
  onToggleWorkspaceHidden,
  onSelectRestoredWorkspace,
  onNotice,
  onRetry,
  onClose,
}: WorkspaceVisibilitySheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [query, setQuery] = useState('');
  const [optimisticHidden, setOptimisticHidden] = useState<
    Record<string, boolean>
  >({});
  const [inFlightIds, setInFlightIds] = useState<readonly string[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const requestTokenRef = useRef(0);
  const inFlightSetRef = useRef<Set<string>>(new Set());
  const currentWorkspaceIdRef = useRef(currentWorkspaceId);
  const prevScopeRef = useRef(scopeKey);
  const prevVisibleRef = useRef(visible);

  currentWorkspaceIdRef.current = currentWorkspaceId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const clearTransientState = useCallback(() => {
    setQuery('');
    setOptimisticHidden({});
    setInFlightIds([]);
    inFlightSetRef.current.clear();
    setLocalError(null);
    setNotice(null);
  }, []);

  useEffect(() => {
    const scopeChanged = prevScopeRef.current !== scopeKey;
    const wasVisible = prevVisibleRef.current;
    prevScopeRef.current = scopeKey;
    prevVisibleRef.current = visible;

    if (scopeChanged) {
      requestTokenRef.current += 1;
      clearTransientState();
      if (wasVisible && visible) {
        onClose();
      }
      return;
    }

    if (visible !== wasVisible) {
      requestTokenRef.current += 1;
      clearTransientState();
    }
  }, [scopeKey, visible, clearTransientState, onClose]);

  // Clear settled optimistic overrides whenever authoritative server IDs update.
  useEffect(() => {
    setOptimisticHidden((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      const next: Record<string, boolean> = {};
      let changed = false;
      for (const id of keys) {
        if (inFlightSetRef.current.has(id)) {
          const val = prev[id];
          if (val !== undefined) next[id] = val;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [hiddenWorkspaceIds]);

  useEffect(() => {
    if (!visible) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        onClose();
        return true;
      }
    );
    return () => subscription.remove();
  }, [visible, onClose]);

  const serverHiddenSet = useMemo(
    () => new Set(hiddenWorkspaceIds),
    [hiddenWorkspaceIds]
  );

  const activeWorkspaces = useMemo(
    () => workspaces.filter((workspace) => workspace.deleted !== true),
    [workspaces]
  );

  const isWorkspaceHidden = useCallback(
    (id: string): boolean => {
      const override = optimisticHidden[id];
      return override !== undefined ? override : serverHiddenSet.has(id);
    },
    [optimisticHidden, serverHiddenSet]
  );

  const { allVisible, allHidden } = useMemo(() => {
    const vis: WorkspaceVisibilityItem[] = [];
    const hid: WorkspaceVisibilityItem[] = [];
    for (const workspace of activeWorkspaces) {
      if (isWorkspaceHidden(workspace.id)) {
        hid.push(workspace);
      } else {
        vis.push(workspace);
      }
    }
    return { allVisible: vis, allHidden: hid };
  }, [activeWorkspaces, isWorkspaceHidden]);

  const normalizedQuery = normalizeSearchText(query);
  const filteredVisible = useMemo(
    () =>
      normalizedQuery
        ? allVisible.filter((w) => matchesSearchQuery([w.name, w.id], query))
        : allVisible,
    [allVisible, normalizedQuery, query]
  );
  const filteredHidden = useMemo(
    () =>
      normalizedQuery
        ? allHidden.filter((w) => matchesSearchQuery([w.name, w.id], query))
        : allHidden,
    [allHidden, normalizedQuery, query]
  );

  const pendingSet = useMemo(() => {
    const combined = new Set(pendingWorkspaceIds);
    for (const id of inFlightIds) combined.add(id);
    return combined;
  }, [pendingWorkspaceIds, inFlightIds]);

  const effectiveStatus: ScreenStatus = !canManageVisibility
    ? 'no-permission'
    : !visibilityResolved && status === 'loading'
      ? 'loading'
      : status;

  const handleToggle = (
    workspace: WorkspaceVisibilityItem,
    nextVisible: boolean
  ) => {
    if (
      !canManageVisibility ||
      !visibilityResolved ||
      pendingSet.has(workspace.id) ||
      inFlightSetRef.current.has(workspace.id)
    ) {
      return;
    }

    const nextHidden = !nextVisible;
    setNotice(null);

    if (offline) {
      setLocalError(m.workspaceHiddenUpdateError);
      return;
    }

    const token = requestTokenRef.current;
    const wasCurrent = currentWorkspaceId === workspace.id;
    const remainingVisibleIfHidden = allVisible.filter(
      (w) => w.id !== workspace.id
    ).length;

    inFlightSetRef.current.add(workspace.id);
    setInFlightIds((prev) => [...prev, workspace.id]);
    setOptimisticHidden((prev) => ({ ...prev, [workspace.id]: nextHidden }));
    setLocalError(null);

    void Promise.resolve()
      .then(() => onToggleWorkspaceHidden(workspace.id, nextHidden))
      .then(async () => {
        if (!mountedRef.current || requestTokenRef.current !== token) return;
        if (nextVisible && currentWorkspaceIdRef.current === null) {
          await onSelectRestoredWorkspace?.(workspace);
        } else if (nextHidden && wasCurrent) {
          const toastMessage =
            remainingVisibleIfHidden === 0
              ? m.workspaceHiddenLastToast
              : m.workspaceHiddenCurrentToast;
          setNotice(toastMessage);
          onNotice?.(toastMessage);
        }
      })
      .catch((error: unknown) => {
        if (!mountedRef.current || requestTokenRef.current !== token) return;
        // Roll back to the server value when the change is refused or fails.
        setOptimisticHidden((prev) => {
          if (!(workspace.id in prev)) return prev;
          const next = { ...prev };
          delete next[workspace.id];
          return next;
        });
        setLocalError(extractErrorMessage(error, m.workspaceHiddenUpdateError));
      })
      .finally(() => {
        if (!mountedRef.current || requestTokenRef.current !== token) return;
        inFlightSetRef.current.delete(workspace.id);
        setInFlightIds((prev) => prev.filter((id) => id !== workspace.id));
        setOptimisticHidden((prev) => {
          if (!(workspace.id in prev)) return prev;
          const next = { ...prev };
          delete next[workspace.id];
          return next;
        });
      });
  };

  const bannerError =
    localError ??
    (visibilityError
      ? visibilityResolved
        ? m.workspaceHiddenUpdateError
        : m.workspaceHiddenLoadError
      : null);

  const renderSectionRows = (
    items: readonly WorkspaceVisibilityItem[],
    isVisibleSection: boolean
  ) =>
    items.map((workspace, index) => {
      const isPending = pendingSet.has(workspace.id);
      const disabled = !canManageVisibility || !visibilityResolved || isPending;
      return (
        <ListRow
          key={workspace.id}
          testID={`workspace-visibility-row-${workspace.id}`}
          title={workspace.name}
          leading={
            <Avatar
              name={workspace.name}
              uri={workspace.avatarUrl}
              initials={workspace.initials}
              size={40}
            />
          }
          divider={index < items.length - 1}
          trailing={
            <Switch
              testID={`workspace-visible-${workspace.id}`}
              value={isVisibleSection}
              disabled={disabled}
              accessibilityLabel={workspace.name}
              onValueChange={(nextValue) => handleToggle(workspace, nextValue)}
            />
          }
        />
      );
    });

  const noSearchMatches =
    normalizedQuery.length > 0 &&
    filteredVisible.length === 0 &&
    filteredHidden.length === 0;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.workspaceManageTitle}
      closeLabel={m.commonClose}
      testID="workspace-visibility-sheet"
    >
      {effectiveStatus !== 'ready' ? (
        <WorkspaceSheetState
          status={effectiveStatus}
          offline={offline}
          locale={locale}
          emptyIcon="layers-outline"
          emptyTitle={m.workspaceSelectEmpty}
          errorTitle={
            visibilityResolved
              ? m.workspaceHiddenUpdateError
              : m.workspaceHiddenLoadError
          }
          errorDescription={errorDescription}
          skeletonCount={4}
          onRetry={onRetry}
          testIDPrefix="workspace-visibility"
        />
      ) : (
        <View style={{ gap: theme.space['3'] }}>
          <Text variant="body-sm" tone="muted">
            {m.workspaceHiddenDescription}
          </Text>

          <SearchField
            testID="workspace-visibility-search"
            value={query}
            onChangeText={setQuery}
            placeholder={m.workspacePickerSearchHint}
            clearLabel={m.commonClearSearch}
          />

          {offline ? (
            <Banner
              testID="workspace-visibility-offline-banner"
              tone="offline"
              title={m.screenOfflineTitle}
              description={m.screenOfflineDescription}
            />
          ) : null}

          {bannerError ? (
            <Banner
              testID="workspace-visibility-error-banner"
              tone="error"
              title={bannerError}
              actionLabel={onRetry ? m.commonRetry : undefined}
              onAction={onRetry}
            />
          ) : null}

          {notice ? (
            <Banner
              testID="workspace-visibility-notice-banner"
              tone="info"
              title={notice}
            />
          ) : null}

          {noSearchMatches ? (
            <EmptyState
              testID="workspace-visibility-no-results"
              icon="search-outline"
              title={m.commonNoSearchResults}
              description={m.workspacePickerNoResultsMessage}
              actionLabel={m.commonClearSearch}
              onAction={() => setQuery('')}
            />
          ) : (
            <View style={{ gap: theme.space['4'] }}>
              {filteredVisible.length > 0 ? (
                <Section title={m.workspaceVisibleTitle}>
                  {renderSectionRows(filteredVisible, true)}
                </Section>
              ) : normalizedQuery.length === 0 ? (
                <Banner
                  testID="workspace-visibility-visible-empty"
                  tone="info"
                  icon="layers-outline"
                  title={
                    allHidden.length === 0
                      ? m.workspaceSelectEmpty
                      : m.workspaceAllHidden
                  }
                />
              ) : null}

              {filteredHidden.length > 0 ? (
                <Section title={m.workspaceHiddenTitle}>
                  {renderSectionRows(filteredHidden, false)}
                </Section>
              ) : normalizedQuery.length === 0 ? (
                <Banner
                  testID="workspace-visibility-hidden-empty"
                  tone="info"
                  icon="eye-off-outline"
                  title={m.workspaceHiddenEmpty}
                />
              ) : null}
            </View>
          )}
        </View>
      )}
    </Sheet>
  );
}
