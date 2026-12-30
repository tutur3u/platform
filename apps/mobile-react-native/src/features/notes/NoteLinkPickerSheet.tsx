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
  Banner,
  Button,
  SearchField,
  Sheet,
  Tabs,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type TabItem,
} from '../../ui';
import { NoteLinkPickerList } from './NoteLinkPickerList';
import {
  buildNotePartScopeId,
  filterVisibleWorkspaceLinks,
  getAllowedLinkKinds,
  isMatchingLinkSearchResponse,
  resolveSafeHttpsUrl,
  type NoteLinkKind,
  type NoteLinkKindPermissions,
  type NoteLinkOption,
  type NoteLinkSearchRequest,
  type NoteLinkSearchResponse,
} from './partsTypes';

export interface NoteLinkPickerSheetProps {
  visible: boolean;
  /** Required account and workspace scope; resets state whenever it changes. */
  scopeKey: string;
  /** Optional current note id; resets state whenever the note changes. */
  noteId?: string | null;
  /** Required locked-note fence: when true, renders nothing and offers no actions. */
  locked: boolean;
  status: ScreenStatus;
  /** Workspace id used to enforce workspace isolation on returned link options. */
  workspaceId?: string | null;
  /** Permission to view notes in this workspace. */
  canViewNotes?: boolean;
  /** Per-category view permissions matching workspace access rights. */
  permissions?: NoteLinkKindPermissions;
  /** Preloaded or parent-managed options for the active workspace. */
  options?: readonly NoteLinkOption[];
  /** Scoped search response; stale answers for earlier queries/scopes are ignored. */
  searchResponse?: NoteLinkSearchResponse | null;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Async or sync search callback; out-of-order responses are ignored. */
  onSearch?: (
    request: NoteLinkSearchRequest
  ) =>
    | void
    | readonly NoteLinkOption[]
    | NoteLinkSearchResponse
    | Promise<void | readonly NoteLinkOption[] | NoteLinkSearchResponse>;
  onSelect: (option: NoteLinkOption) => void | Promise<void>;
  onRetry?: () => void;
  onActionError?: (error: unknown) => void;
  onClose: () => void;
}

function isSearchResponseObject(
  value: unknown
): value is NoteLinkSearchResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    'items' in value &&
    Array.isArray((value as { items?: unknown }).items)
  );
}

export function NoteLinkPickerSheet(props: NoteLinkPickerSheetProps) {
  if (props.locked) {
    return null;
  }

  return (
    <NoteLinkPickerSheetBody
      key={buildNotePartScopeId(props.scopeKey, props.noteId)}
      {...props}
    />
  );
}

function NoteLinkPickerSheetBody({
  visible,
  scopeKey,
  noteId = null,
  locked,
  status,
  workspaceId = null,
  canViewNotes = false,
  permissions,
  options,
  searchResponse = null,
  offline = false,
  errorBanner = null,
  locale = 'en',
  onSearch,
  onSelect,
  onRetry,
  onActionError,
  onClose,
}: NoteLinkPickerSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const allowedKinds = useMemo(
    () => getAllowedLinkKinds(permissions),
    [permissions]
  );

  const isNoPermission =
    !canViewNotes || status === 'no-permission' || allowedKinds.length === 0;

  const [selectedKind, setSelectedKind] = useState<NoteLinkKind>(
    () => allowedKinds[0] ?? 'task'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [asyncItems, setAsyncItems] = useState<
    readonly NoteLinkOption[] | null
  >(null);
  const [searching, setSearching] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [latestRequestId, setLatestRequestId] = useState(0);

  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);
  const visibleRef = useRef(visible);
  const activeIdentityRef = useRef(buildNotePartScopeId(scopeKey, noteId));
  const onSearchRef = useRef(onSearch);
  const onActionErrorRef = useRef(onActionError);

  onSearchRef.current = onSearch;
  onActionErrorRef.current = onActionError;
  visibleRef.current = visible;
  activeIdentityRef.current = buildNotePartScopeId(scopeKey, noteId);

  const activeKind = allowedKinds.includes(selectedKind)
    ? selectedKind
    : (allowedKinds[0] ?? 'task');

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!visible || isNoPermission) {
      requestIdRef.current += 1;
      setSearching(false);
      setRefreshing(false);
      if (!visible) {
        setSearchQuery('');
        setAsyncItems(null);
        setSearchFailed(false);
        setSelectedKind(allowedKinds[0] ?? 'task');
      }
    }
  }, [allowedKinds, isNoPermission, visible]);

  const runSearch = useCallback(
    (kind: NoteLinkKind, query: string, refresh: boolean) => {
      const handler = onSearchRef.current;
      if (!handler || isNoPermission || !visibleRef.current || locked) return;

      const requestId = requestIdRef.current + 1;
      requestIdRef.current = requestId;
      setLatestRequestId(requestId);
      setSearchFailed(false);
      if (refresh) setRefreshing(true);
      else setSearching(true);

      const identity = activeIdentityRef.current;
      const request: NoteLinkSearchRequest = {
        scopeKey,
        kind,
        query: query.trim(),
        requestId,
        refresh,
      };

      const isCurrent = () =>
        mountedRef.current &&
        visibleRef.current &&
        activeIdentityRef.current === identity &&
        requestIdRef.current === requestId;

      const settleIfCurrent = (
        result: void | readonly NoteLinkOption[] | NoteLinkSearchResponse
      ) => {
        if (!isCurrent()) return;
        setSearching(false);
        setRefreshing(false);
        if (result === undefined) return;
        if (isSearchResponseObject(result)) {
          if (
            isMatchingLinkSearchResponse(result, {
              scopeKey,
              kind,
              query: request.query,
              latestRequestId: requestId,
            })
          ) {
            setAsyncItems(result.items);
          }
          return;
        }
        setAsyncItems(result);
      };

      try {
        const output = handler(request);
        if (
          output !== null &&
          output !== undefined &&
          typeof (output as PromiseLike<unknown>).then === 'function'
        ) {
          Promise.resolve(output).then(settleIfCurrent, (error: unknown) => {
            if (!isCurrent()) return;
            setSearching(false);
            setRefreshing(false);
            setSearchFailed(true);
            onActionErrorRef.current?.(error);
          });
        } else {
          settleIfCurrent(
            output as void | readonly NoteLinkOption[] | NoteLinkSearchResponse
          );
        }
      } catch (error: unknown) {
        if (!isCurrent()) return;
        setSearching(false);
        setRefreshing(false);
        setSearchFailed(true);
        onActionErrorRef.current?.(error);
      }
    },
    [isNoPermission, locked, scopeKey]
  );

  useEffect(() => {
    if (!visible || isNoPermission || locked || !onSearchRef.current) return;
    runSearch(activeKind, searchQuery, false);
  }, [activeKind, isNoPermission, locked, runSearch, searchQuery, visible]);

  const selectLock = useSubmitLock({ onError: onActionError });

  const rawOptions = useMemo<readonly NoteLinkOption[]>(() => {
    if (isNoPermission) return [];
    if (asyncItems !== null) return asyncItems;
    if (searchResponse !== null) {
      return isMatchingLinkSearchResponse(searchResponse, {
        scopeKey,
        kind: activeKind,
        query: searchQuery,
        latestRequestId,
      })
        ? searchResponse.items
        : [];
    }
    return options ?? [];
  }, [
    activeKind,
    asyncItems,
    isNoPermission,
    latestRequestId,
    options,
    scopeKey,
    searchQuery,
    searchResponse,
  ]);

  const visibleOptions = useMemo(
    () =>
      filterVisibleWorkspaceLinks(rawOptions, {
        kind: activeKind,
        query: searchQuery,
        workspaceId,
        permissions,
      }),
    [activeKind, permissions, rawOptions, searchQuery, workspaceId]
  );

  const kindTabs = useMemo<readonly TabItem<NoteLinkKind>[]>(() => {
    const labels: Record<NoteLinkKind, string> = {
      task: m.notesLinkTasks,
      event: m.notesLinkEvents,
      finance: m.notesLinkFinance,
      note: m.notesTitle,
      meeting: m.notesLinkMeetings,
    };
    return allowedKinds.map((kind) => ({ key: kind, label: labels[kind] }));
  }, [
    allowedKinds,
    m.notesLinkEvents,
    m.notesLinkFinance,
    m.notesLinkMeetings,
    m.notesLinkTasks,
    m.notesTitle,
  ]);

  const handleKindChange = (nextKind: NoteLinkKind) => {
    if (nextKind === activeKind) return;
    setSelectedKind(nextKind);
    setAsyncItems(null);
    setSearchFailed(false);
  };

  const handleRefresh = () => {
    if (onSearchRef.current) runSearch(activeKind, searchQuery, true);
    else onRetry?.();
  };

  const handleSelectOption = (option: NoteLinkOption) => {
    if (isNoPermission || locked) return;
    const safeUrl = resolveSafeHttpsUrl(option.url);
    if (!safeUrl) return;
    selectLock.run(() => onSelect({ ...option, url: safeUrl }));
  };

  const isColdLoading =
    !isNoPermission &&
    (status === 'loading' || searching) &&
    visibleOptions.length === 0;
  const isErrorState =
    !isNoPermission &&
    (status === 'error' || searchFailed) &&
    visibleOptions.length === 0;
  const isEmptyState =
    !isNoPermission &&
    !isColdLoading &&
    !isErrorState &&
    (status === 'empty' || visibleOptions.length === 0);

  const refreshHandler = onSearch || onRetry ? handleRefresh : undefined;

  return (
    <Sheet
      testID="note-link-picker-sheet"
      visible={visible}
      onClose={onClose}
      title={isNoPermission ? m.notesTitle : m.notesLinkWork}
      closeLabel={m.commonClose}
      dismissDisabled={selectLock.isLocked}
      scrollable={false}
    >
      <View style={{ gap: theme.space['3'] }}>
        {!isNoPermission ? (
          <>
            <Tabs
              testID="note-link-kind-tabs"
              items={kindTabs}
              value={activeKind}
              onChange={handleKindChange}
              scrollable
            />
            <SearchField
              testID="note-link-search-input"
              value={searchQuery}
              onChangeText={(next) => {
                setSearchQuery(next);
                setSearchFailed(false);
              }}
              placeholder={m.notesSearchWork}
              clearLabel={m.commonClearSearch}
            />
            {offline && visibleOptions.length > 0 ? (
              <Banner
                testID="note-link-picker-offline-banner"
                tone="offline"
                title={m.screenOfflineTitle}
                description={m.screenOfflineDescription}
                actionLabel={refreshHandler ? m.commonRetry : undefined}
                onAction={refreshHandler}
              />
            ) : null}
            {errorBanner || (searchFailed && visibleOptions.length > 0) ? (
              <Banner
                testID="note-link-picker-error-banner"
                tone="error"
                title={errorBanner ?? m.notesLoadError}
                actionLabel={refreshHandler ? m.commonRetry : undefined}
                onAction={refreshHandler}
              />
            ) : null}
            {refreshing ? (
              <Button
                testID="note-link-picker-refreshing"
                label={m.commonLoading}
                variant="ghost"
                size="sm"
                loading
                disabled
              />
            ) : null}
          </>
        ) : null}

        <NoteLinkPickerList
          locked={locked}
          isNoPermission={isNoPermission}
          isColdLoading={isColdLoading}
          isErrorState={isErrorState}
          isEmptyState={isEmptyState}
          offline={offline}
          refreshing={refreshing}
          activeKind={activeKind}
          options={visibleOptions}
          disabled={selectLock.isLocked}
          locale={locale}
          onSelect={handleSelectOption}
          onRefresh={refreshHandler}
        />
      </View>
    </Sheet>
  );
}
