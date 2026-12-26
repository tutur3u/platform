import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  Sheet,
  SkeletonRows,
  Text,
  TextArea,
  TextField,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { ChatFilterChip } from './ChatFilterChip';
import { ChatParticipantPicker } from './ChatParticipantPicker';
import {
  CHAT_CONVERSATION_DESCRIPTION_MAX_LENGTH,
  CHAT_CONVERSATION_MAX_PARTICIPANTS,
  CHAT_CONVERSATION_TITLE_MAX_LENGTH,
  CHAT_CREATE_CONVERSATION_KINDS,
  filterContactableDirectoryPeople,
  isPlainTextQueryReady,
  matchPlainTextFields,
  requiresChatParticipants,
  type ChatCreateConversationDraft,
  type ChatDirectoryPerson,
} from './findTypes';
import type { ChatConversationKind } from './types';

export interface ChatCreateConversationSheetProps {
  visible: boolean;
  /** Account and workspace scope key; changing it resets all form state and closes the sheet. */
  scopeKey: string;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  canCreate?: boolean;
  creating?: boolean;
  directoryResults?: readonly ChatDirectoryPerson[];
  directoryLoading?: boolean;
  directoryError?: string | null;
  blockedUserIds?: readonly string[];
  onSearchDirectory?: (
    query: string
  ) =>
    | Promise<readonly ChatDirectoryPerson[] | void>
    | readonly ChatDirectoryPerson[]
    | void;
  onCreate: (
    draft: ChatCreateConversationDraft
  ) => Promise<void | boolean | string | null> | void | boolean | string | null;
  onCreateError?: (error: unknown) => void;
  onRetry?: () => void;
  onClose: () => void;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message.trim()
    : fallback;
}

export function ChatCreateConversationSheet({
  visible,
  scopeKey,
  status = 'ready',
  offline = false,
  errorBanner,
  locale = 'en',
  canCreate = false,
  creating = false,
  directoryResults = [],
  directoryLoading = false,
  directoryError = null,
  blockedUserIds = [],
  onSearchDirectory,
  onCreate,
  onCreateError,
  onRetry,
  onClose,
}: ChatCreateConversationSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [kind, setKind] = useState<ChatConversationKind>('channel');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [participantQuery, setParticipantQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  const [selectedPeople, setSelectedPeople] = useState<
    Readonly<Record<string, ChatDirectoryPerson>>
  >({});
  const [asyncDir, setAsyncDir] = useState<
    readonly ChatDirectoryPerson[] | null
  >(null);
  const [dirLoading, setDirLoading] = useState(false);
  const [dirError, setDirError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const mountedRef = useRef(true);
  const scopeKeyRef = useRef(scopeKey);
  const prevScopeKeyRef = useRef(scopeKey);
  const prevVisibleRef = useRef(visible);
  const queryRef = useRef(participantQuery);
  const dirSeqRef = useRef(0);
  const createSeqRef = useRef(0);

  scopeKeyRef.current = scopeKey;
  queryRef.current = participantQuery;

  const blockedSet = useMemo(() => new Set(blockedUserIds), [blockedUserIds]);

  const resetFormState = useCallback(() => {
    dirSeqRef.current += 1;
    createSeqRef.current += 1;
    setKind('channel');
    setTitle('');
    setDescription('');
    setParticipantQuery('');
    setSelectedIds([]);
    setSelectedPeople({});
    setAsyncDir(null);
    setDirLoading(false);
    setDirError(null);
    setSubmitError(null);
    setConfirmDiscardOpen(false);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      dirSeqRef.current += 1;
      createSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (prevScopeKeyRef.current === scopeKey) return;
    prevScopeKeyRef.current = scopeKey;
    resetFormState();
    if (visible) onClose();
  }, [scopeKey, visible, onClose, resetFormState]);

  useEffect(() => {
    if (prevVisibleRef.current && !visible) resetFormState();
    prevVisibleRef.current = visible;
  }, [visible, resetFormState]);

  useEffect(() => {
    if (status === 'no-permission') {
      setConfirmDiscardOpen(false);
    }
  }, [status]);

  useEffect(() => {
    setSelectedIds((prev) => {
      const next = prev.filter((id) => {
        if (blockedSet.has(id)) return false;
        const p = selectedPeople[id];
        return !p || (p.blocked !== true && p.canContact !== false);
      });
      return next.length === prev.length ? prev : next;
    });
  }, [blockedSet, selectedPeople]);

  const effectiveSelectedIds = useMemo(
    () => selectedIds.filter((id) => !blockedSet.has(id)),
    [selectedIds, blockedSet]
  );
  const selectedIdSet = useMemo(
    () => new Set(effectiveSelectedIds),
    [effectiveSelectedIds]
  );

  const { isLocked, run } = useSubmitLock({
    locked: creating,
    onError: (error) => {
      if (!mountedRef.current) return;
      setSubmitError(errorMessage(error, m.chatActionFailed));
      onCreateError?.(error);
    },
  });

  const isDirty =
    title.trim().length > 0 ||
    description.trim().length > 0 ||
    effectiveSelectedIds.length > 0;

  const requestClose = useCallback(() => {
    if (isLocked) return;
    if (status === 'no-permission' || !isDirty) {
      onClose();
      return;
    }
    setConfirmDiscardOpen(true);
  }, [isDirty, isLocked, onClose, status]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (confirmDiscardOpen) {
        setConfirmDiscardOpen(false);
        return true;
      }
      requestClose();
      return true;
    });
    return () => sub.remove();
  }, [confirmDiscardOpen, requestClose, visible]);

  const runDirectorySearch = useCallback(
    (rawQuery: string) => {
      const trimmed = rawQuery.trim();
      const seq = ++dirSeqRef.current;
      const capturedScope = scopeKeyRef.current;
      setDirError(null);
      if (!onSearchDirectory) return;
      if (!isPlainTextQueryReady(trimmed)) {
        setAsyncDir(null);
        setDirLoading(false);
        return;
      }
      const isCurrent = () =>
        mountedRef.current &&
        dirSeqRef.current === seq &&
        scopeKeyRef.current === capturedScope &&
        queryRef.current.trim() === trimmed;
      try {
        const result = onSearchDirectory(trimmed);
        if (result && typeof result === 'object' && 'then' in result) {
          setDirLoading(true);
          Promise.resolve(result).then(
            (people) => {
              if (!isCurrent()) return;
              setDirLoading(false);
              setAsyncDir(Array.isArray(people) ? people : null);
            },
            (error: unknown) => {
              if (!isCurrent()) return;
              setDirLoading(false);
              setDirError(errorMessage(error, m.chatActionFailed));
            }
          );
        } else {
          setDirLoading(false);
          setAsyncDir(Array.isArray(result) ? result : null);
        }
      } catch (error: unknown) {
        if (isCurrent()) {
          setDirLoading(false);
          setDirError(errorMessage(error, m.chatActionFailed));
        }
      }
    },
    [m.chatActionFailed, onSearchDirectory]
  );

  const handleQueryChange = useCallback(
    (next: string) => {
      queryRef.current = next;
      setParticipantQuery(next);
      runDirectorySearch(next);
    },
    [runDirectorySearch]
  );

  const visiblePeople = useMemo(() => {
    const trimmed = participantQuery.trim();
    if (onSearchDirectory) {
      if (!isPlainTextQueryReady(trimmed)) return [];
      const source = asyncDir !== null ? asyncDir : directoryResults;
      return filterContactableDirectoryPeople(source, blockedSet);
    }
    const contactable = filterContactableDirectoryPeople(
      directoryResults,
      blockedSet
    );
    if (trimmed.length === 0) return contactable;
    return contactable.filter((person) =>
      matchPlainTextFields([person.displayName, person.handle], trimmed)
    );
  }, [
    asyncDir,
    blockedSet,
    directoryResults,
    onSearchDirectory,
    participantQuery,
  ]);

  const hiddenSelectedPeople = useMemo(() => {
    const shown = new Set(visiblePeople.map((p) => p.id));
    return effectiveSelectedIds
      .filter((id) => !shown.has(id))
      .map((id) => selectedPeople[id])
      .filter(
        (p): p is ChatDirectoryPerson =>
          p != null &&
          !blockedSet.has(p.id) &&
          p.blocked !== true &&
          p.canContact !== false
      );
  }, [blockedSet, effectiveSelectedIds, selectedPeople, visiblePeople]);

  const titleTooLong = title.trim().length > CHAT_CONVERSATION_TITLE_MAX_LENGTH;
  const descriptionTooLong =
    description.trim().length > CHAT_CONVERSATION_DESCRIPTION_MAX_LENGTH;
  const titleError = titleTooLong
    ? formatMessage(
        m.chatTextLimitExceeded,
        { limit: CHAT_CONVERSATION_TITLE_MAX_LENGTH },
        locale
      )
    : undefined;
  const descriptionError = descriptionTooLong
    ? formatMessage(
        m.chatTextLimitExceeded,
        { limit: CHAT_CONVERSATION_DESCRIPTION_MAX_LENGTH },
        locale
      )
    : undefined;
  const participantLimitError = formatMessage(
    m.chatParticipantLimitExceeded,
    { limit: CHAT_CONVERSATION_MAX_PARTICIPANTS },
    locale
  );

  const handleTogglePerson = useCallback(
    (person: ChatDirectoryPerson) => {
      if (
        !canCreate ||
        isLocked ||
        blockedSet.has(person.id) ||
        person.blocked === true ||
        person.canContact === false
      ) {
        return;
      }
      if (
        !selectedIdSet.has(person.id) &&
        effectiveSelectedIds.length >= CHAT_CONVERSATION_MAX_PARTICIPANTS
      ) {
        setSubmitError(participantLimitError);
        return;
      }
      setSubmitError(null);
      setSelectedIds((prev) =>
        prev.includes(person.id)
          ? prev.filter((id) => id !== person.id)
          : [...prev, person.id]
      );
      setSelectedPeople((prev) => ({ ...prev, [person.id]: person }));
    },
    [
      blockedSet,
      canCreate,
      effectiveSelectedIds.length,
      isLocked,
      participantLimitError,
      selectedIdSet,
    ]
  );

  const needsParticipants = requiresChatParticipants(kind);
  const canSubmit =
    status === 'ready' &&
    canCreate &&
    !isLocked &&
    (!needsParticipants || effectiveSelectedIds.length > 0);

  const handleCreate = useCallback(() => {
    if (!canSubmit) return;
    if (titleTooLong) {
      setSubmitError(titleError ?? m.chatActionFailed);
      return;
    }
    if (descriptionTooLong) {
      setSubmitError(descriptionError ?? m.chatActionFailed);
      return;
    }
    if (
      needsParticipants &&
      effectiveSelectedIds.length > CHAT_CONVERSATION_MAX_PARTICIPANTS
    ) {
      setSubmitError(participantLimitError);
      return;
    }
    const capturedScope = scopeKeyRef.current;
    const capturedSeq = ++createSeqRef.current;
    setSubmitError(null);
    const isCurrent = () =>
      mountedRef.current &&
      scopeKeyRef.current === capturedScope &&
      createSeqRef.current === capturedSeq;

    const trimmedTitle = title.trim();
    const trimmedDescription = description.trim();
    const draft: ChatCreateConversationDraft = {
      type: kind,
      ...(trimmedTitle.length > 0 ? { title: trimmedTitle } : {}),
      ...(trimmedDescription.length > 0
        ? { description: trimmedDescription }
        : {}),
      ...(needsParticipants && effectiveSelectedIds.length > 0
        ? { participantUserIds: [...effectiveSelectedIds] }
        : {}),
      ...(kind === 'ai' ? { aiEnabled: true, autoReply: true } : {}),
    };

    run(async () => {
      let outcome: void | boolean | string | null;
      try {
        outcome = await onCreate(draft);
      } catch (error: unknown) {
        if (!isCurrent()) return;
        throw error;
      }
      if (!isCurrent()) return;
      if (outcome === false || outcome === null) {
        setSubmitError(m.chatActionFailed);
        return;
      }
      resetFormState();
      onClose();
    });
  }, [
    canSubmit,
    description,
    descriptionError,
    descriptionTooLong,
    effectiveSelectedIds,
    kind,
    m.chatActionFailed,
    needsParticipants,
    onClose,
    onCreate,
    participantLimitError,
    resetFormState,
    run,
    title,
    titleError,
    titleTooLong,
  ]);

  const kindLabel = (value: ChatConversationKind): string => {
    switch (value) {
      case 'ai':
        return m.chatAi;
      case 'channel':
        return m.chatChannels;
      case 'direct':
        return m.chatDirect;
      case 'group':
        return m.chatGroups;
    }
  };

  const isNoPermission = status === 'no-permission';
  const activeErrorBanner = submitError ?? errorBanner ?? null;

  const renderBody = () => {
    if (isNoPermission) {
      return (
        <EmptyState
          testID="chat-create-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.chatNoAccessTitle}
          description={m.chatNoAccessDescription}
        />
      );
    }
    if (status === 'loading') {
      return <SkeletonRows count={4} loadingLabel={m.commonLoading} />;
    }
    if (status === 'error') {
      return offline ? (
        <EmptyState
          testID="chat-create-offline-state"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.chatRetry : undefined}
          onAction={onRetry}
        />
      ) : (
        <ErrorState
          testID="chat-create-error-state"
          title={m.commonSomethingWentWrong}
          description={errorBanner ?? undefined}
          retryLabel={onRetry ? m.chatRetry : undefined}
          onRetry={onRetry}
        />
      );
    }
    if (status === 'empty') {
      return (
        <EmptyState
          testID="chat-create-empty-state"
          icon="chatbubbles-outline"
          tone="blue"
          title={m.chatNoWorkspace}
        />
      );
    }

    return (
      <View style={{ gap: theme.space['4'] }}>
        {offline ? (
          <Banner
            testID="chat-create-offline-banner"
            tone="offline"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
            actionLabel={onRetry ? m.chatRetry : undefined}
            onAction={onRetry}
          />
        ) : null}
        {activeErrorBanner ? (
          <Banner
            testID="chat-create-error-banner"
            tone="error"
            title={activeErrorBanner}
            actionLabel={!submitError && onRetry ? m.chatRetry : undefined}
            onAction={!submitError ? onRetry : undefined}
          />
        ) : null}

        <View style={{ gap: theme.space['2'] }}>
          <Text variant="ui-sm" tone="default">
            {m.chatConversationType}
          </Text>
          <View style={[styles.chipWrap, { gap: theme.space['2'] }]}>
            {CHAT_CREATE_CONVERSATION_KINDS.map((option) => (
              <ChatFilterChip
                key={option}
                testID={`chat-create-type-${option}`}
                label={kindLabel(option)}
                selected={kind === option}
                role="radio"
                disabled={!canCreate || isLocked}
                onPress={() => {
                  setKind(option);
                  setSubmitError(null);
                }}
              />
            ))}
          </View>
        </View>

        <TextField
          testID="chat-create-title"
          label={m.chatConversationTitleHint}
          placeholder={m.chatConversationTitleHint}
          value={title}
          errorText={titleError}
          editable={canCreate && !isLocked}
          onChangeText={(next) => {
            setTitle(next);
            if (submitError) setSubmitError(null);
          }}
        />

        <TextArea
          testID="chat-create-description"
          label={m.chatConversationDescriptionHint}
          placeholder={m.chatConversationDescriptionHint}
          value={description}
          errorText={descriptionError}
          editable={canCreate && !isLocked}
          minHeight={96}
          onChangeText={(next) => {
            setDescription(next);
            if (submitError) setSubmitError(null);
          }}
        />

        {needsParticipants ? (
          <ChatParticipantPicker
            query={participantQuery}
            onQueryChange={handleQueryChange}
            visiblePeople={visiblePeople}
            hiddenSelectedPeople={hiddenSelectedPeople}
            selectedIdSet={selectedIdSet}
            loading={directoryLoading || dirLoading}
            error={dirError ?? directoryError}
            disabled={!canCreate || isLocked}
            onRetrySearch={() => runDirectorySearch(participantQuery)}
            onTogglePerson={handleTogglePerson}
            labels={{
              selectParticipants: m.chatSelectParticipants,
              clearSearch: m.commonClearSearch,
              loading: m.commonLoading,
              noDirectoryResults: m.chatNoDirectoryResults,
              unknownSender: m.chatUnknownSender,
              retry: m.chatRetry,
            }}
          />
        ) : null}
      </View>
    );
  };

  return (
    <>
      <Sheet
        visible={visible}
        onClose={requestClose}
        title={isNoPermission ? m.chatTitle : m.chatCreateConversation}
        closeLabel={m.commonClose}
        dismissDisabled={isLocked}
        testID="chat-create-conversation-sheet"
        footer={
          status === 'ready' && canCreate ? (
            <Button
              testID="chat-create-submit"
              label={m.chatCreate}
              variant="primary"
              loading={isLocked}
              disabled={!canSubmit}
              onPress={handleCreate}
              fullWidth
            />
          ) : undefined
        }
      >
        {renderBody()}
      </Sheet>

      <Dialog
        testID="chat-create-discard-dialog"
        visible={visible && !isNoPermission && confirmDiscardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onCancel={() => setConfirmDiscardOpen(false)}
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          resetFormState();
          onClose();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
});
