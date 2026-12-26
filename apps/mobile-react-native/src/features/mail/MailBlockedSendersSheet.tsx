import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  IconButton,
  ListRow,
  Sheet,
  SkeletonRows,
  Switch,
  Text,
  TextField,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  formatMailSenderBlockDisplay,
  isMailBlockInvalidError,
  parseMailSenderBlockInput,
  type MailSenderBlock,
  type MailSenderBlockCreateInput,
} from './mailSettingsTypes';

export interface MailBlockedSendersSheetProps {
  /** Required account and workspace scope key; changing it resets form state, closes dialogs, and ignores late answers. */
  scopeKey: string;
  mailboxId: string;
  visible: boolean;
  status: ScreenStatus;
  blocks: readonly MailSenderBlock[];
  onClose: () => void;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  canManage?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void | Promise<void>;
  onRetry?: () => void;
  onAddBlock?: (input: MailSenderBlockCreateInput) => void | Promise<void>;
  onRemoveBlock?: (
    block: MailSenderBlock,
    options: { restoreToInbox: boolean }
  ) => void | Promise<void>;
  onActionError?: (error: unknown) => void;
}

interface PendingUnblockConfirm {
  block: MailSenderBlock;
  restoreToInbox: boolean;
}

const keyExtractor = (item: MailSenderBlock) => item.id;

export function MailBlockedSendersSheet({
  scopeKey,
  mailboxId,
  visible,
  status,
  blocks,
  onClose,
  offline = false,
  errorBanner,
  locale = 'en',
  canManage = false,
  refreshing = false,
  onRefresh,
  onRetry,
  onAddBlock,
  onRemoveBlock,
  onActionError,
}: MailBlockedSendersSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const identity = `${scopeKey}::${mailboxId}`;
  const [input, setInput] = useState('');
  const [moveExisting, setMoveExisting] = useState(true);
  const [inputError, setInputError] = useState<string | null>(null);
  const [pendingAdd, setPendingAdd] =
    useState<MailSenderBlockCreateInput | null>(null);
  const [addDialogError, setAddDialogError] = useState<string | null>(null);
  const [unblockChoiceTarget, setUnblockChoiceTarget] =
    useState<MailSenderBlock | null>(null);
  const [pendingUnblock, setPendingUnblock] =
    useState<PendingUnblockConfirm | null>(null);
  const [unblockDialogError, setUnblockDialogError] = useState<string | null>(
    null
  );
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const generationRef = useRef(0);
  const prevIdentityRef = useRef(identity);

  const resetLocalState = useCallback(() => {
    generationRef.current += 1;
    setInput('');
    setMoveExisting(true);
    setInputError(null);
    setPendingAdd(null);
    setAddDialogError(null);
    setUnblockChoiceTarget(null);
    setPendingUnblock(null);
    setUnblockDialogError(null);
    setConfirmDiscardOpen(false);
  }, []);

  useEffect(() => {
    if (prevIdentityRef.current === identity) return;
    prevIdentityRef.current = identity;
    resetLocalState();
    if (visible) {
      onClose();
    }
  }, [identity, onClose, resetLocalState, visible]);

  useEffect(() => {
    if (!visible) {
      resetLocalState();
    }
  }, [resetLocalState, visible]);

  useEffect(() => {
    if (!canManage || status === 'no-permission') {
      setPendingAdd(null);
      setAddDialogError(null);
      setUnblockChoiceTarget(null);
      setPendingUnblock(null);
      setUnblockDialogError(null);
      setConfirmDiscardOpen(false);
    }
  }, [canManage, status]);

  const addLock = useSubmitLock();
  const removeLock = useSubmitLock();
  const busy = addLock.isLocked || removeLock.isLocked;
  const canMutate =
    canManage && !offline && status !== 'no-permission' && !busy;

  const handleRequestClose = useCallback(() => {
    if (busy) return;
    if (input.trim().length > 0 && canManage && status !== 'no-permission') {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  }, [busy, canManage, input, onClose, status]);

  const handleStartAdd = useCallback(() => {
    if (!canMutate || !onAddBlock) return;
    const parsed = parseMailSenderBlockInput(input);
    if (!parsed) {
      setInputError(m.mailBlockInvalid);
      return;
    }
    setInputError(null);
    setAddDialogError(null);
    setPendingAdd({
      kind: parsed.kind,
      value: parsed.value,
      moveExisting,
    });
  }, [canMutate, input, m.mailBlockInvalid, moveExisting, onAddBlock]);

  const handleConfirmAdd = useCallback(() => {
    const target = pendingAdd;
    if (!target || !onAddBlock || !canManage || offline) return;
    const callGeneration = generationRef.current;
    setAddDialogError(null);

    addLock.run(async () => {
      try {
        await onAddBlock(target);
        if (generationRef.current !== callGeneration) return;
        setInput('');
        setInputError(null);
        setPendingAdd(null);
      } catch (error: unknown) {
        if (generationRef.current !== callGeneration) return;
        const message = isMailBlockInvalidError(error)
          ? m.mailBlockInvalid
          : error instanceof Error && error.message.trim().length > 0
            ? error.message
            : m.commonSomethingWentWrong;
        setAddDialogError(message);
        onActionError?.(error);
      }
    });
  }, [
    addLock,
    canManage,
    m.commonSomethingWentWrong,
    m.mailBlockInvalid,
    offline,
    onActionError,
    onAddBlock,
    pendingAdd,
  ]);

  const handleConfirmUnblock = useCallback(() => {
    const target = pendingUnblock;
    if (!target || !onRemoveBlock || !canManage || offline) return;
    const callGeneration = generationRef.current;
    setUnblockDialogError(null);

    removeLock.run(async () => {
      try {
        await onRemoveBlock(target.block, {
          restoreToInbox: target.restoreToInbox,
        });
        if (generationRef.current !== callGeneration) return;
        setPendingUnblock(null);
      } catch (error: unknown) {
        if (generationRef.current !== callGeneration) return;
        setUnblockDialogError(
          error instanceof Error && error.message.trim().length > 0
            ? error.message
            : m.commonSomethingWentWrong
        );
        onActionError?.(error);
      }
    });
  }, [
    canManage,
    m.commonSomethingWentWrong,
    offline,
    onActionError,
    onRemoveBlock,
    pendingUnblock,
    removeLock,
  ]);

  const renderBlockItem = useCallback(
    ({ item, index }: ListRenderItemInfo<MailSenderBlock>) => {
      const display = formatMailSenderBlockDisplay(item);
      return (
        <ListRow
          testID={`mail-blocked-sender-${item.id}`}
          title={display}
          divider={index < blocks.length - 1}
          trailing={
            canManage && onRemoveBlock ? (
              <IconButton
                testID={`mail-unblock-sender-${item.id}`}
                icon="trash-outline"
                variant="destructive"
                accessibilityLabel={`${m.mailUnblockSender} ${display}`}
                disabled={offline || busy}
                onPress={() => {
                  setUnblockDialogError(null);
                  setUnblockChoiceTarget(item);
                }}
              />
            ) : null
          }
        />
      );
    },
    [
      blocks.length,
      busy,
      canManage,
      m.mailUnblockSender,
      offline,
      onRemoveBlock,
    ]
  );

  const refreshControl = onRefresh ? (
    <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
  ) : undefined;

  const pendingAddDisplay = pendingAdd
    ? formatMailSenderBlockDisplay(pendingAdd)
    : '';
  const pendingAddDescription = pendingAdd
    ? pendingAdd.moveExisting
      ? `${formatMessage(m.mailBlockSenderConfirm, { sender: pendingAddDisplay }, locale)}\n${m.mailBlockMoveExisting}`
      : formatMessage(
          m.mailBlockSenderConfirm,
          { sender: pendingAddDisplay },
          locale
        )
    : undefined;

  const pendingUnblockDisplay = pendingUnblock
    ? formatMailSenderBlockDisplay(pendingUnblock.block)
    : '';
  const pendingUnblockDescription = pendingUnblock
    ? pendingUnblock.restoreToInbox
      ? `${formatMessage(m.mailUnblockSenderConfirm, { sender: pendingUnblockDisplay }, locale)}\n${m.mailUnblockRestore}`
      : formatMessage(
          m.mailUnblockSenderConfirm,
          { sender: pendingUnblockDisplay },
          locale
        )
    : undefined;

  const renderBody = () => {
    if (status === 'no-permission') {
      return (
        <EmptyState
          testID="mail-blocked-senders-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.mailTitle}
          description={m.mailAccessRequired}
        />
      );
    }

    const showOfflineFull =
      offline &&
      blocks.length === 0 &&
      (status === 'empty' || status === 'error' || status === 'ready');

    const resolvedErrorBanner =
      errorBanner ??
      (status === 'error' && blocks.length > 0
        ? m.commonSomethingWentWrong
        : null);

    const formHeader = (
      <View style={{ gap: theme.space['3'], marginBottom: theme.space['3'] }}>
        {offline ? (
          <Banner
            testID="mail-blocked-senders-offline-banner"
            tone="offline"
            title={m.screenOfflineTitle}
            description={m.mailBlockedSendersOfflineDescription}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        ) : null}

        {resolvedErrorBanner ? (
          <Banner
            testID="mail-blocked-senders-error-banner"
            tone="error"
            title={resolvedErrorBanner}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        ) : null}

        {canManage && onAddBlock ? (
          <View style={{ gap: theme.space['3'] }}>
            <TextField
              testID="mail-block-sender-input"
              label={m.mailBlockSender}
              placeholder={m.mailBlockSenderPlaceholder}
              value={input}
              onChangeText={(next) => {
                setInput(next);
                if (inputError) setInputError(null);
              }}
              errorText={inputError ?? undefined}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              editable={!offline && !busy}
            />
            <Switch
              testID="mail-block-move-existing"
              label={m.mailBlockMoveExisting}
              value={moveExisting}
              disabled={offline || busy}
              onValueChange={setMoveExisting}
            />
            <Button
              testID="mail-block-sender-submit"
              label={m.mailBlockSender}
              loading={addLock.isLocked}
              disabled={!canMutate || input.trim().length === 0}
              onPress={handleStartAdd}
              fullWidth
            />
          </View>
        ) : null}
      </View>
    );

    if (showOfflineFull) {
      return (
        <EmptyState
          testID="mail-blocked-senders-offline"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.mailBlockedSendersOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      );
    }

    if (status === 'loading') {
      return (
        <View style={styles.content}>
          {formHeader}
          <SkeletonRows count={3} loadingLabel={m.commonLoading} />
        </View>
      );
    }

    if (status === 'error' && blocks.length === 0) {
      return (
        <View style={styles.content}>
          {formHeader}
          <ErrorState
            testID="mail-blocked-senders-error"
            title={m.commonSomethingWentWrong}
            retryLabel={onRetry ? m.commonRetry : undefined}
            onRetry={onRetry}
          />
        </View>
      );
    }

    return (
      <FlatList
        key={identity}
        data={blocks}
        keyExtractor={keyExtractor}
        renderItem={renderBlockItem}
        refreshControl={refreshControl}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={formHeader}
        ListEmptyComponent={
          <EmptyState
            testID="mail-blocked-senders-empty"
            icon="ban-outline"
            tone="gray"
            title={m.mailNoBlockedSenders}
          />
        }
        contentContainerStyle={{ paddingBottom: theme.space['4'] }}
      />
    );
  };

  return (
    <>
      <Sheet
        testID="mail-blocked-senders-sheet"
        visible={visible}
        onClose={handleRequestClose}
        title={m.mailBlockedSenders}
        closeLabel={m.commonClose}
        dismissDisabled={busy}
        scrollable={false}
      >
        {renderBody()}
      </Sheet>

      <Dialog
        testID="mail-block-confirm-dialog"
        visible={pendingAdd !== null}
        title={m.mailBlockSender}
        description={pendingAddDescription}
        confirmLabel={m.mailBlockSender}
        cancelLabel={m.commonCancel}
        confirmLoading={addLock.isLocked}
        onCancel={() => {
          if (!addLock.isLocked) {
            setPendingAdd(null);
            setAddDialogError(null);
          }
        }}
        onConfirm={handleConfirmAdd}
      >
        {addDialogError ? (
          <Banner
            testID="mail-block-confirm-error"
            tone="error"
            title={addDialogError}
          />
        ) : null}
      </Dialog>

      <Sheet
        testID="mail-unblock-choice-sheet"
        visible={unblockChoiceTarget !== null}
        onClose={() => setUnblockChoiceTarget(null)}
        title={m.mailUnblockSender}
        closeLabel={m.commonClose}
      >
        {unblockChoiceTarget ? (
          <View style={{ gap: theme.space['2'] }}>
            <Text variant="body-sm" tone="muted">
              {formatMailSenderBlockDisplay(unblockChoiceTarget)}
            </Text>
            <ListRow
              testID="mail-unblock-only-option"
              title={m.mailUnblockSender}
              leadingIcon="remove-circle-outline"
              divider
              onPress={() => {
                const target = unblockChoiceTarget;
                setUnblockChoiceTarget(null);
                setUnblockDialogError(null);
                setPendingUnblock({ block: target, restoreToInbox: false });
              }}
            />
            <ListRow
              testID="mail-unblock-restore-option"
              title={m.mailUnblockRestore}
              leadingIcon="arrow-undo-outline"
              onPress={() => {
                const target = unblockChoiceTarget;
                setUnblockChoiceTarget(null);
                setUnblockDialogError(null);
                setPendingUnblock({ block: target, restoreToInbox: true });
              }}
            />
          </View>
        ) : null}
      </Sheet>

      <Dialog
        testID="mail-unblock-confirm-dialog"
        visible={pendingUnblock !== null}
        title={m.mailUnblockSender}
        description={pendingUnblockDescription}
        confirmLabel={m.mailUnblockSender}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={removeLock.isLocked}
        onCancel={() => {
          if (!removeLock.isLocked) {
            setPendingUnblock(null);
            setUnblockDialogError(null);
          }
        }}
        onConfirm={handleConfirmUnblock}
      >
        {unblockDialogError ? (
          <Banner
            testID="mail-unblock-confirm-error"
            tone="error"
            title={unblockDialogError}
          />
        ) : null}
      </Dialog>

      <Dialog
        testID="mail-blocked-senders-discard-dialog"
        visible={confirmDiscardOpen}
        title={m.mailDiscardSettingsTitle}
        description={m.mailDiscardSettingsDescription}
        confirmLabel={m.mailDiscardSettingsAction}
        cancelLabel={m.commonCancel}
        destructive
        onCancel={() => setConfirmDiscardOpen(false)}
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          resetLocalState();
          onClose();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  content: {
    width: '100%',
  },
});
