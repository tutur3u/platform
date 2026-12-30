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
  Button,
  Dialog,
  ListRow,
  ScreenStateGate,
  SearchField,
  Section,
  Sheet,
  SkeletonRows,
  Text,
  TextField,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { ChatFriendRequestsSection } from './ChatFriendRequestsSection';
import {
  filterVisibleDirectoryUsers,
  filterVisibleFriendRequests,
  formatPersonName,
  isValidFriendRequestEmail,
  toBlockedIdSet,
} from './peopleSafety';
import type {
  ChatFriendRequestItem,
  ChatFriendRequestsData,
  ChatUserProfile,
} from './peopleTypes';

const MIN_DIRECTORY_QUERY_LENGTH = 2;

export interface ChatDirectorySheetProps {
  visible: boolean;
  /** Account and workspace scope key; changing it resets all sheet state. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  directoryUsers: readonly ChatUserProfile[];
  directoryLoading?: boolean;
  friendRequests: ChatFriendRequestsData;
  blockedUserIds?: readonly string[] | ReadonlySet<string>;
  onSearchPeople?: (query: string) => void;
  onSendFriendRequest?: (email: string) => void | Promise<void>;
  onRespondFriendRequest?: (
    request: ChatFriendRequestItem,
    decision: 'accepted' | 'declined'
  ) => void | Promise<void>;
  onRevokeFriendRequest?: (
    request: ChatFriendRequestItem
  ) => void | Promise<void>;
  onReportUser?: (user: ChatUserProfile) => void;
  onBlockUser?: (user: ChatUserProfile) => void;
  onRetry?: () => void;
  onClose: () => void;
}

export function ChatDirectorySheet({
  visible,
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  directoryUsers,
  directoryLoading = false,
  friendRequests,
  blockedUserIds,
  onSearchPeople,
  onSendFriendRequest,
  onRespondFriendRequest,
  onRevokeFriendRequest,
  onReportUser,
  onBlockUser,
  onRetry,
  onClose,
}: ChatDirectorySheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [searchQuery, setSearchQuery] = useState('');
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [busyRequestIds, setBusyRequestIds] = useState<Set<string>>(new Set());
  const [discardOpen, setDiscardOpen] = useState(false);

  const generationRef = useRef(0);
  const prevScopeKeyRef = useRef(scopeKey);
  const prevVisibleRef = useRef(visible);
  const busyRequestIdsRef = useRef<Set<string>>(new Set());
  const emailRef = useRef('');
  emailRef.current = email;

  const resetDirectoryState = useCallback(() => {
    generationRef.current += 1;
    busyRequestIdsRef.current = new Set();
    setSearchQuery('');
    setEmail('');
    setEmailError(null);
    setActionError(null);
    setActionSuccess(null);
    setBusyRequestIds(new Set());
    setDiscardOpen(false);
  }, []);

  useEffect(() => {
    if (prevScopeKeyRef.current === scopeKey) return;
    prevScopeKeyRef.current = scopeKey;
    resetDirectoryState();
    onSearchPeople?.('');
    if (visible) onClose();
  }, [onClose, onSearchPeople, resetDirectoryState, scopeKey, visible]);

  useEffect(() => {
    if (prevVisibleRef.current && !visible) {
      resetDirectoryState();
    }
    prevVisibleRef.current = visible;
  }, [resetDirectoryState, visible]);

  const isNoPermission = status === 'no-permission';

  useEffect(() => {
    if (isNoPermission) {
      setDiscardOpen(false);
    }
  }, [isNoPermission]);

  const sendRequestLock = useSubmitLock();
  const hasUnsavedEmail = email.trim().length > 0;

  const requestClose = useCallback(() => {
    if (sendRequestLock.isLocked) return;
    if (!isNoPermission && hasUnsavedEmail) {
      setDiscardOpen(true);
      return;
    }
    onClose();
  }, [hasUnsavedEmail, isNoPermission, onClose, sendRequestLock.isLocked]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      requestClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, requestClose]);

  const blockedSet = useMemo(
    () => toBlockedIdSet(blockedUserIds),
    [blockedUserIds]
  );
  const visibleUsers = useMemo(
    () => filterVisibleDirectoryUsers(directoryUsers, blockedSet),
    [directoryUsers, blockedSet]
  );
  const visibleRequests = useMemo(
    () => filterVisibleFriendRequests(friendRequests, blockedSet),
    [friendRequests, blockedSet]
  );

  const handleSearchChange = (next: string) => {
    setSearchQuery(next);
    const trimmed = next.trim();
    onSearchPeople?.(
      trimmed.length >= MIN_DIRECTORY_QUERY_LENGTH ? trimmed : ''
    );
  };

  const handleSendFriendRequest = () => {
    if (!onSendFriendRequest || sendRequestLock.isLocked) return;
    const trimmed = email.trim();
    setEmailError(null);
    setActionError(null);
    setActionSuccess(null);

    if (trimmed.length === 0) return;
    if (!isValidFriendRequestEmail(trimmed)) {
      setEmailError(m.chatFriendRequestInvalidEmail);
      return;
    }

    const generation = generationRef.current;
    sendRequestLock.run(async () => {
      try {
        await onSendFriendRequest(trimmed);
        if (generationRef.current !== generation) return;
        if (emailRef.current.trim() === trimmed) {
          setEmail('');
        }
        setActionSuccess(m.chatFriendRequestSent);
      } catch {
        if (generationRef.current !== generation) return;
        setActionError(m.chatActionFailed);
      }
    });
  };

  const runRequestAction = (
    requestId: string,
    action: () => void | Promise<void>
  ) => {
    if (busyRequestIdsRef.current.has(requestId)) return;
    const generation = generationRef.current;
    busyRequestIdsRef.current.add(requestId);
    setBusyRequestIds(new Set(busyRequestIdsRef.current));
    setActionError(null);
    setActionSuccess(null);

    Promise.resolve()
      .then(() => action())
      .catch(() => {
        if (generationRef.current !== generation) return;
        setActionError(m.chatActionFailed);
      })
      .finally(() => {
        if (generationRef.current !== generation) return;
        busyRequestIdsRef.current.delete(requestId);
        setBusyRequestIds(new Set(busyRequestIdsRef.current));
      });
  };

  const hasSavedContent =
    !isNoPermission &&
    (visibleUsers.length > 0 ||
      visibleRequests.incoming.length > 0 ||
      visibleRequests.outgoing.length > 0 ||
      visibleRequests.accepted.length > 0);

  return (
    <>
      <Sheet
        visible={visible}
        onClose={requestClose}
        title={m.chatDirectory}
        closeLabel={m.commonClose}
        dismissDisabled={sendRequestLock.isLocked}
        testID="chat-directory-sheet"
      >
        <ScreenStateGate
          status={status}
          offline={offline}
          hasSavedContent={hasSavedContent}
          errorBanner={errorBanner}
          emptyIcon="people-outline"
          onRetry={onRetry}
          labels={{
            loading: m.commonLoading,
            emptyTitle: m.chatNoDirectoryResults,
            errorTitle: m.commonSomethingWentWrong,
            retryLabel: m.chatRetry,
            offlineTitle: m.screenOfflineTitle,
            offlineDescription: m.screenOfflineDescription,
            noPermissionTitle: m.chatNoAccessTitle,
            noPermissionDescription: m.chatNoAccessDescription,
          }}
        >
          <View style={{ gap: theme.space['4'] }}>
            <View style={{ gap: theme.space['2'] }}>
              <SearchField
                value={searchQuery}
                onChangeText={handleSearchChange}
                placeholder={m.chatSearchPeople}
                clearLabel={m.commonClearSearch}
                testID="chat-directory-search"
              />

              {directoryLoading ? (
                <SkeletonRows
                  count={2}
                  loadingLabel={m.commonLoading}
                  testID="chat-directory-loading"
                />
              ) : visibleUsers.length === 0 ? (
                <Text
                  variant="body-sm"
                  tone="muted"
                  testID="chat-directory-empty"
                >
                  {m.chatNoDirectoryResults}
                </Text>
              ) : (
                <Section>
                  {visibleUsers.map((user, index) => {
                    const name = formatPersonName(user, m.chatUnknownSender);
                    return (
                      <ListRow
                        key={user.id}
                        title={name}
                        subtitle={user.handle ?? undefined}
                        leading={
                          <Avatar
                            name={name}
                            uri={user.avatarUrl}
                            size={36}
                            tone="blue"
                          />
                        }
                        divider={index < visibleUsers.length - 1}
                        testID={`chat-directory-user-${user.id}`}
                      />
                    );
                  })}
                </Section>
              )}
            </View>

            <View style={{ gap: theme.space['2'] }}>
              <Text variant="heading" accessibilityRole="header">
                {m.chatFriendRequests}
              </Text>

              <TextField
                label={m.chatEmailHint}
                placeholder={m.chatEmailHint}
                value={email}
                errorText={emailError ?? undefined}
                editable={!sendRequestLock.isLocked}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onChangeText={(next) => {
                  setEmail(next);
                  setEmailError(null);
                  setActionError(null);
                  setActionSuccess(null);
                }}
                testID="chat-directory-email"
              />

              <Button
                label={m.commonCreate}
                variant="primary"
                loading={sendRequestLock.isLocked}
                disabled={
                  sendRequestLock.isLocked ||
                  email.trim().length === 0 ||
                  !onSendFriendRequest
                }
                onPress={handleSendFriendRequest}
                fullWidth
                testID="chat-directory-send-request"
              />

              {actionError ? (
                <Banner
                  tone="error"
                  title={actionError}
                  testID="chat-directory-error"
                />
              ) : null}

              {actionSuccess ? (
                <Banner
                  tone="success"
                  title={actionSuccess}
                  testID="chat-directory-success"
                />
              ) : null}
            </View>

            <ChatFriendRequestsSection
              locale={locale}
              requests={visibleRequests}
              busyRequestIds={busyRequestIds}
              hasRespondCallback={Boolean(onRespondFriendRequest)}
              hasRevokeCallback={Boolean(onRevokeFriendRequest)}
              onRespond={(request, decision) => {
                if (!onRespondFriendRequest) return;
                runRequestAction(request.id, () =>
                  onRespondFriendRequest(request, decision)
                );
              }}
              onRevoke={(request) => {
                if (!onRevokeFriendRequest) return;
                runRequestAction(request.id, () =>
                  onRevokeFriendRequest(request)
                );
              }}
              onReportUser={onReportUser}
              onBlockUser={onBlockUser}
            />
          </View>
        </ScreenStateGate>
      </Sheet>

      <Dialog
        visible={visible && !isNoPermission && discardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onCancel={() => setDiscardOpen(false)}
        onConfirm={() => {
          setDiscardOpen(false);
          setEmail('');
          setEmailError(null);
          onClose();
        }}
        testID="chat-directory-discard-dialog"
      />
    </>
  );
}
