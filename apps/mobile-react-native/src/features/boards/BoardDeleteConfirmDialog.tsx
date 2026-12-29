import React, { useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Sheet,
  Text,
  useSubmitLock,
  useTheme,
} from '../../ui';
import {
  extractErrorMessage,
  type BoardDeleteDialogMode,
} from './boardTrashTypes';
import type { BoardSummary } from './types';

export interface BoardDeleteConfirmDialogProps {
  /** Required account + workspace scope key; changing it resets state and closes the dialog. */
  scopeKey: string;
  visible: boolean;
  mode: BoardDeleteDialogMode;
  board: BoardSummary | null;
  locale?: Locale;
  offline?: boolean;
  /** Permission to move a board to recently deleted (trash). */
  canMoveToTrash?: boolean;
  /** Permission to permanently delete a board. */
  canDeleteForever?: boolean;
  /** Permission to restore a recently deleted board. */
  canRestore?: boolean;
  onMoveToTrash?: (board: BoardSummary) => void | Promise<void>;
  onDeleteForever?: (board: BoardSummary) => void | Promise<void>;
  onRestore?: (board: BoardSummary) => void | Promise<void>;
  onClose: () => void;
}

export function BoardDeleteConfirmDialog({
  scopeKey,
  visible,
  mode,
  board,
  locale = 'en',
  offline = false,
  canMoveToTrash = false,
  canDeleteForever = false,
  canRestore = false,
  onMoveToTrash,
  onDeleteForever,
  onRestore,
  onClose,
}: BoardDeleteConfirmDialogProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [confirmedPermanent, setConfirmedPermanent] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const generationRef = useRef(0);
  const prevScopeRef = useRef(scopeKey);
  const prevBoardIdRef = useRef<string | null>(board?.id ?? null);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const { isLocked, run } = useSubmitLock();

  useEffect(() => {
    const prevBoardId = prevBoardIdRef.current;
    const scopeChanged = prevScopeRef.current !== scopeKey;
    const boardChanged = prevBoardId !== (board?.id ?? null);
    if (scopeChanged || boardChanged) {
      generationRef.current += 1;
      prevScopeRef.current = scopeKey;
      prevBoardIdRef.current = board?.id ?? null;
      setConfirmedPermanent(false);
      setErrorMessage(null);
      if (
        (scopeChanged || (boardChanged && prevBoardId !== null)) &&
        visibleRef.current
      ) {
        onClose();
      }
    }
  }, [scopeKey, board?.id, onClose]);

  useEffect(() => {
    if (!visible) {
      generationRef.current += 1;
      setConfirmedPermanent(false);
      setErrorMessage(null);
    }
  }, [visible, mode]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (isLocked) return true;
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, isLocked, onClose]);

  const boardName = board?.name?.trim() || m.taskEstimatesUnnamedBoard;
  const isPermanent = mode === 'permanent';
  const isAlreadyInTrash = Boolean(board?.recentlyDeleted);
  const showTrashFirst =
    isPermanent &&
    !isAlreadyInTrash &&
    canMoveToTrash &&
    Boolean(onMoveToTrash);
  const showRestoreOption =
    isPermanent && isAlreadyInTrash && canRestore && Boolean(onRestore);
  const allowSoftTrash =
    !isPermanent && canMoveToTrash && Boolean(onMoveToTrash);
  const allowPermanentDelete =
    isPermanent && canDeleteForever && Boolean(onDeleteForever);
  const hasNoAllowedAction = isPermanent
    ? !allowPermanentDelete
    : !allowSoftTrash;

  const handleClose = () => {
    if (isLocked) return;
    onClose();
  };

  const executeGuarded = (action: () => void | Promise<void>) => {
    const capturedGen = generationRef.current;
    const capturedScope = scopeKey;
    const capturedBoardId = board?.id ?? null;

    setErrorMessage(null);
    run(async () => {
      try {
        await action();
        if (
          generationRef.current !== capturedGen ||
          prevScopeRef.current !== capturedScope ||
          prevBoardIdRef.current !== capturedBoardId
        ) {
          return;
        }
        onClose();
      } catch (error: unknown) {
        if (
          generationRef.current !== capturedGen ||
          prevScopeRef.current !== capturedScope ||
          prevBoardIdRef.current !== capturedBoardId
        ) {
          return;
        }
        setErrorMessage(extractErrorMessage(error, m.commonSomethingWentWrong));
      }
    });
  };

  const handleMoveToTrash = () => {
    if (!board || !canMoveToTrash || !onMoveToTrash || isLocked) return;
    executeGuarded(() => onMoveToTrash(board));
  };

  const handleRestore = () => {
    if (!board || !canRestore || !onRestore || isLocked) return;
    executeGuarded(() => onRestore(board));
  };

  const handleDeleteForever = () => {
    if (
      !board ||
      !allowPermanentDelete ||
      !onDeleteForever ||
      !confirmedPermanent ||
      isLocked
    ) {
      return;
    }
    executeGuarded(() => onDeleteForever(board));
  };

  const title = hasNoAllowedAction
    ? m.taskBoardsTitle
    : isPermanent
      ? formatMessage(
          m.boardTrashDeleteForeverTitle,
          { name: boardName },
          locale
        )
      : formatMessage(
          m.boardTrashDeleteConfirmTitle,
          { name: boardName },
          locale
        );

  return (
    <Sheet
      testID="board-delete-confirm-dialog"
      visible={visible && board !== null}
      onClose={handleClose}
      dismissDisabled={isLocked}
      title={title}
      closeLabel={m.commonClose}
      footer={
        hasNoAllowedAction ? undefined : (
          <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
            <Button
              testID="board-delete-cancel"
              label={m.commonCancel}
              variant={showTrashFirst ? 'outline' : 'primary'}
              disabled={isLocked}
              onPress={handleClose}
              style={styles.flex}
            />
            {allowSoftTrash ? (
              <Button
                testID="board-delete-confirm-trash"
                label={m.taskBoardsDelete}
                variant="destructive"
                icon="trash-outline"
                loading={isLocked}
                disabled={isLocked}
                onPress={handleMoveToTrash}
                style={styles.flex}
              />
            ) : null}
            {allowPermanentDelete ? (
              <Button
                testID="board-delete-confirm-forever"
                label={m.taskBoardsDeleteForever}
                variant="destructive"
                icon="trash-outline"
                loading={isLocked}
                disabled={!confirmedPermanent || isLocked}
                onPress={handleDeleteForever}
                style={styles.flex}
              />
            ) : null}
          </View>
        )
      }
    >
      {hasNoAllowedAction ? (
        <EmptyState
          testID="board-delete-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.taskBoardsAccessDeniedTitle}
          description={m.taskBoardsAccessDeniedDescription}
        />
      ) : (
        <View style={{ gap: theme.space['3'] }}>
          {offline ? (
            <Banner
              testID="board-delete-offline-banner"
              tone="offline"
              title={m.screenOfflineTitle}
              description={m.screenOfflineDescription}
            />
          ) : null}

          {errorMessage ? (
            <Banner
              testID="board-delete-error"
              tone="error"
              title={errorMessage}
            />
          ) : null}

          {isPermanent ? (
            <>
              <Banner
                testID="board-delete-permanent-warning"
                tone="warning"
                title={formatMessage(
                  m.boardTrashDeleteForeverDescription,
                  { name: boardName },
                  locale
                )}
              />

              {showTrashFirst ? (
                <Card testID="board-delete-trash-first-card">
                  <View style={{ gap: theme.space['2'] + theme.space['0.5'] }}>
                    <Text variant="body-sm" tone="muted">
                      {formatMessage(
                        m.boardTrashMoveToTrashHint,
                        { name: boardName },
                        locale
                      )}
                    </Text>
                    <Button
                      testID="board-delete-move-to-trash"
                      label={m.boardTrashMoveToTrashFirst}
                      variant="primary"
                      icon="trash-outline"
                      disabled={isLocked}
                      onPress={handleMoveToTrash}
                      fullWidth
                    />
                  </View>
                </Card>
              ) : null}

              {isAlreadyInTrash ? (
                <Card testID="board-delete-in-trash-card">
                  <View style={{ gap: theme.space['2'] + theme.space['0.5'] }}>
                    <Text variant="body-sm" tone="muted">
                      {formatMessage(
                        m.boardTrashAlreadyInTrashNote,
                        { name: boardName },
                        locale
                      )}
                    </Text>
                    {showRestoreOption ? (
                      <Button
                        testID="board-delete-restore"
                        label={m.taskBoardsRestore}
                        variant="secondary"
                        icon="arrow-undo-outline"
                        disabled={isLocked}
                        onPress={handleRestore}
                        fullWidth
                      />
                    ) : null}
                  </View>
                </Card>
              ) : null}

              {allowPermanentDelete ? (
                <Checkbox
                  testID="board-delete-permanent-check"
                  checked={confirmedPermanent}
                  disabled={isLocked}
                  label={formatMessage(
                    m.boardTrashConfirmPermanentCheck,
                    { name: boardName },
                    locale
                  )}
                  onChange={setConfirmedPermanent}
                />
              ) : null}
            </>
          ) : (
            <Text variant="body" tone="muted">
              {formatMessage(
                m.boardTrashDeleteConfirmDescription,
                { name: boardName },
                locale
              )}
            </Text>
          )}
        </View>
      )}
    </Sheet>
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
