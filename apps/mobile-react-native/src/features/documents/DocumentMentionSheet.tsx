import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Banner,
  EmptyState,
  ListRow,
  SearchField,
  Section,
  Sheet,
  SkeletonRows,
  useTheme,
  type IconName,
  type SorbetHueName,
} from '../../ui';
import {
  DOCUMENT_MENTION_GROUP_ORDER,
  filterDocumentMentions,
  getDateMentionOptions,
  mergeMentionOptions,
  resolveCheckedHttpsAvatarUrl,
} from './documentEditHelpers';
import type { DocumentMentionOption, DocumentMentionType } from './editTypes';

const TASK_SEARCH_DEBOUNCE_MS = 300;
const TASK_SEARCH_MIN_CHARS = 2;

export interface DocumentMentionSheetProps {
  /** Required account + workspace scope; clears search, ignores stale results, and closes on change. */
  scopeKey: string;
  /** Current document id; clears search, ignores stale results, and closes on change. */
  documentId: string;
  visible: boolean;
  locale?: Locale;
  /** Only people and entities the host says the current user may see. */
  options: readonly DocumentMentionOption[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  /** Optional server task search scoped by the host; answers for older queries are ignored. */
  onSearchTasks?: (query: string) => Promise<readonly DocumentMentionOption[]>;
  onSelect: (option: DocumentMentionOption) => void;
  onPickCustomDate?: () => void;
  onClose: () => void;
  /** Optional clock override for deterministic date shortcuts. */
  now?: Date;
  testID?: string;
}

function localizedMentionLabel(
  option: DocumentMentionOption,
  m: ReturnType<typeof getMessages>
): string {
  if (option.type !== 'date') return option.label;
  switch (option.id) {
    case 'today':
      return m.documentsMentionToday;
    case 'tomorrow':
      return m.documentsMentionTomorrow;
    case 'next-week':
      return m.documentsMentionNextWeek;
    case 'next-month':
      return m.documentsMentionNextMonth;
    default:
      return option.label;
  }
}

function groupTitle(
  type: DocumentMentionType,
  m: ReturnType<typeof getMessages>
): string {
  switch (type) {
    case 'user':
      return m.documentsMentionPeople;
    case 'workspace':
      return m.documentsMentionWorkspaces;
    case 'project':
      return m.documentsMentionProjects;
    case 'task':
      return m.documentsMentionTasks;
    case 'date':
      return m.documentsMentionDates;
  }
}

function mentionVisual(type: DocumentMentionType): {
  icon: IconName;
  tone: SorbetHueName;
} {
  switch (type) {
    case 'user':
      return { icon: 'person-outline', tone: 'green' };
    case 'workspace':
      return { icon: 'business-outline', tone: 'orange' };
    case 'project':
      return { icon: 'cube-outline', tone: 'teal' };
    case 'task':
      return { icon: 'checkmark-circle-outline', tone: 'blue' };
    case 'date':
      return { icon: 'calendar-outline', tone: 'pink' };
  }
}

/**
 * Mention picker sheet matching Flutter `DocumentMentionSheet` (`document_mention_sheet.dart`).
 * Shows only people and entities supplied by the host plus date shortcuts,
 * debounces task search by 300 ms at >= 2 chars, and ignores stale search answers.
 */
export function DocumentMentionSheet({
  scopeKey,
  documentId,
  visible,
  locale = 'en',
  options,
  loading = false,
  error = null,
  onRetry,
  onSearchTasks,
  onSelect,
  onPickCustomDate,
  onClose,
  now,
  testID = 'document-mention-sheet',
}: DocumentMentionSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const identity = `${scopeKey}:${documentId}`;

  const [query, setQuery] = useState('');
  const [foundTasks, setFoundTasks] = useState<
    readonly DocumentMentionOption[]
  >([]);

  const mountedRef = useRef(true);
  const identityRef = useRef(identity);
  const visibleRef = useRef(visible);
  const searchTokenRef = useRef(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCloseRef = useRef(onClose);
  const onSearchTasksRef = useRef(onSearchTasks);

  onCloseRef.current = onClose;
  onSearchTasksRef.current = onSearchTasks;

  const cancelPendingSearch = () => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    searchTokenRef.current += 1;
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelPendingSearch();
    };
  }, []);

  useEffect(() => {
    const identityChanged = identityRef.current !== identity;
    const becameHidden = visibleRef.current && !visible;

    identityRef.current = identity;
    visibleRef.current = visible;

    if (identityChanged) {
      cancelPendingSearch();
      setQuery('');
      setFoundTasks([]);
      if (visible) {
        onCloseRef.current();
      }
      return;
    }

    if (becameHidden) {
      cancelPendingSearch();
      setQuery('');
      setFoundTasks([]);
    }
  }, [identity, visible]);

  const handleQueryChange = (next: string) => {
    setQuery(next);
    cancelPendingSearch();

    const trimmed = next.trim();
    const searchFn = onSearchTasksRef.current;
    if (!searchFn || trimmed.length < TASK_SEARCH_MIN_CHARS) {
      setFoundTasks([]);
      return;
    }

    const token = searchTokenRef.current;
    const capturedIdentity = identityRef.current;

    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      Promise.resolve(searchFn(trimmed))
        .then((results) => {
          if (
            !mountedRef.current ||
            !visibleRef.current ||
            searchTokenRef.current !== token ||
            identityRef.current !== capturedIdentity
          ) {
            return;
          }
          setFoundTasks(results);
        })
        .catch(() => {
          // Local host-provided options remain visible; failed search adds nothing.
        });
    }, TASK_SEARCH_DEBOUNCE_MS);
  };

  const nowKey = now ? now.toDateString() : 'current';
  const dateShortcuts = useMemo(
    () => getDateMentionOptions(now ?? new Date()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [nowKey]
  );

  const mergedAndFiltered = useMemo(() => {
    const local = [...options, ...dateShortcuts];
    const combined = mergeMentionOptions(local, foundTasks);
    return filterDocumentMentions(combined, query, (option) =>
      localizedMentionLabel(option, m)
    );
  }, [options, dateShortcuts, foundTasks, query, m]);

  const grouped = useMemo(
    () =>
      DOCUMENT_MENTION_GROUP_ORDER.map((type) => ({
        type,
        items: mergedAndFiltered.filter((option) => option.type === type),
      })).filter((group) => group.items.length > 0),
    [mergedAndFiltered]
  );

  const showCustomDate = query.trim().length === 0 && Boolean(onPickCustomDate);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.documentsInsertMention}
      closeLabel={m.commonClose}
      testID={testID}
    >
      <View style={{ gap: theme.space['3'] }}>
        <SearchField
          testID="document-mention-search"
          value={query}
          onChangeText={handleQueryChange}
          placeholder={m.documentsMentionSearch}
          clearLabel={m.commonClearSearch}
          autoFocus
        />

        {loading ? (
          <SkeletonRows
            testID="document-mention-loading"
            count={4}
            loadingLabel={m.commonLoading}
          />
        ) : null}

        {error ? (
          <Banner
            testID="document-mention-error"
            title={error}
            tone="error"
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        ) : null}

        {!loading && grouped.length === 0 ? (
          <EmptyState
            testID="document-mention-empty"
            icon="search-outline"
            title={m.documentsMentionEmpty}
          />
        ) : null}

        {grouped.map((group) => (
          <Section key={group.type} title={groupTitle(group.type, m)}>
            {group.items.map((option, index) => {
              const label = localizedMentionLabel(option, m);
              const title =
                option.displayNumber != null
                  ? `#${option.displayNumber} ${label}`
                  : label;
              const visual = mentionVisual(option.type);
              const safeAvatarUri = resolveCheckedHttpsAvatarUrl(
                option.avatarUrl
              );
              const showAvatar =
                option.type === 'user' || safeAvatarUri !== null;

              return (
                <ListRow
                  key={`${option.type}:${option.id}`}
                  testID={`document-mention-item-${option.type}-${option.id}`}
                  title={title}
                  subtitle={option.subtitle ?? undefined}
                  leading={
                    showAvatar ? (
                      <Avatar
                        testID={`document-mention-avatar-${option.type}-${option.id}`}
                        name={label}
                        uri={safeAvatarUri}
                        size={36}
                        tone={visual.tone}
                      />
                    ) : undefined
                  }
                  leadingIcon={showAvatar ? undefined : visual.icon}
                  leadingTone={visual.tone}
                  divider={index < group.items.length - 1}
                  onPress={() => onSelect(option)}
                />
              );
            })}
          </Section>
        ))}

        {showCustomDate && onPickCustomDate ? (
          <Section>
            <ListRow
              testID="document-mention-custom-date"
              title={m.documentsMentionCustomDate}
              leadingIcon="calendar-outline"
              leadingTone="blue"
              showChevron
              onPress={onPickCustomDate}
            />
          </Section>
        ) : null}
      </View>
    </Sheet>
  );
}
