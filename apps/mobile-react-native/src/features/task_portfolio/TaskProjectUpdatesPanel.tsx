import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  Section,
  Text,
  TextArea,
  useSubmitLock,
  useTheme,
} from '../../ui';
import type { TaskProjectUpdate } from './types';

export interface TaskProjectUpdatesPanelProps {
  locale?: Locale;
  scopeKey: string;
  currentUserId: string;
  updates: readonly TaskProjectUpdate[];
  onPostUpdate?: (content: string) => void | Promise<void>;
  onEditUpdate?: (updateId: string, content: string) => void | Promise<void>;
  onDeleteUpdate?: (updateId: string) => void | Promise<void>;
  onUpdateError?: (error: unknown) => void;
}

export function TaskProjectUpdatesPanel({
  locale = 'en',
  scopeKey,
  currentUserId,
  updates,
  onPostUpdate,
  onEditUpdate,
  onDeleteUpdate,
  onUpdateError,
}: TaskProjectUpdatesPanelProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [newContent, setNewContent] = useState('');
  const newContentRef = useRef('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const editContentRef = useRef('');
  const [deleting, setDeleting] = useState<TaskProjectUpdate | null>(null);
  const [emptyError, setEmptyError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const scopeEpochRef = useRef(0);
  const pendingEpochRef = useRef(0);

  useEffect(() => {
    scopeEpochRef.current += 1;
    newContentRef.current = '';
    setNewContent('');
    setEditingId(null);
    editContentRef.current = '';
    setEditContent('');
    setDeleting(null);
    setEmptyError(null);
    setDeleteError(null);
  }, [scopeKey]);

  useEffect(
    () => () => {
      scopeEpochRef.current += 1;
    },
    []
  );

  const { isLocked, run } = useSubmitLock({
    onError: (error) => {
      if (pendingEpochRef.current !== scopeEpochRef.current) return;
      setDeleteError(
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : m.commonSomethingWentWrong
      );
      onUpdateError?.(error);
    },
  });

  const handlePost = () => {
    const rawSubmitted = newContent;
    const trimmed = rawSubmitted.trim();
    if (!trimmed) {
      setEmptyError(m.taskPortfolioUpdateCannotBeEmpty);
      return;
    }
    setEmptyError(null);
    setDeleteError(null);
    if (!onPostUpdate) return;
    const epoch = scopeEpochRef.current;
    pendingEpochRef.current = epoch;
    run(async () => {
      await onPostUpdate(trimmed);
      if (epoch !== scopeEpochRef.current) return;
      if (newContentRef.current === rawSubmitted) {
        newContentRef.current = '';
        setNewContent('');
      }
    });
  };

  const handleSaveEdit = (updateId: string) => {
    const rawSubmitted = editContent;
    const trimmed = rawSubmitted.trim();
    if (!trimmed) {
      setEmptyError(m.taskPortfolioUpdateCannotBeEmpty);
      return;
    }
    setEmptyError(null);
    setDeleteError(null);
    if (!onEditUpdate) return;
    const epoch = scopeEpochRef.current;
    pendingEpochRef.current = epoch;
    run(async () => {
      await onEditUpdate(updateId, trimmed);
      if (epoch !== scopeEpochRef.current) return;
      if (editContentRef.current === rawSubmitted) {
        setEditingId(null);
        editContentRef.current = '';
        setEditContent('');
      }
    });
  };

  return (
    <Section title={m.taskPortfolioProjectUpdates} grouped={false}>
      <View style={{ gap: theme.space['3'] }}>
        {emptyError ? (
          <Banner
            tone="error"
            title={emptyError}
            testID="project-updates-empty-error"
          />
        ) : null}

        {onPostUpdate ? (
          <Card>
            <View style={{ gap: theme.space['2'] }}>
              <TextArea
                value={newContent}
                onChangeText={(next) => {
                  newContentRef.current = next;
                  setNewContent(next);
                }}
                placeholder={m.taskPortfolioUpdatePlaceholder}
                minHeight={88}
                testID="project-update-composer"
              />
              <Button
                label={
                  isLocked
                    ? m.taskPortfolioPostingUpdate
                    : m.taskPortfolioPostUpdate
                }
                loading={isLocked}
                disabled={isLocked}
                onPress={handlePost}
                testID="project-update-post"
              />
            </View>
          </Card>
        ) : null}

        {updates.length === 0 ? (
          <Text variant="body-sm" tone="muted">
            {m.taskPortfolioNoProjectUpdates}
          </Text>
        ) : (
          updates.map((update) => {
            const isAuthor = update.creatorId === currentUserId;
            const isEditing = editingId === update.id;

            return (
              <Card key={update.id} testID={`project-update-${update.id}`}>
                <View style={{ gap: theme.space['2'] }}>
                  <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
                    <Text variant="ui-sm">
                      {update.creatorName?.trim() || m.taskPortfolioUnknownUser}
                    </Text>
                    <View style={[styles.rowMeta, { gap: theme.space['1.5'] }]}>
                      {update.isEdited ? (
                        <Badge
                          label={m.taskPortfolioUpdateEdited}
                          tone="neutral"
                          calm
                        />
                      ) : null}
                      <Text variant="small" tone="muted">
                        {update.createdAtLabel}
                      </Text>
                    </View>
                  </View>

                  {isEditing ? (
                    <TextArea
                      value={editContent}
                      onChangeText={(next) => {
                        editContentRef.current = next;
                        setEditContent(next);
                      }}
                      placeholder={m.inputPlaceholderUpdate}
                      minHeight={80}
                      testID={`project-update-edit-input-${update.id}`}
                    />
                  ) : (
                    <Text variant="body">{update.content}</Text>
                  )}

                  {isAuthor ? (
                    <View
                      style={[styles.actionsRow, { gap: theme.space['2'] }]}
                    >
                      {isEditing ? (
                        <>
                          <Button
                            label={m.commonCancel}
                            variant="outline"
                            size="sm"
                            disabled={isLocked}
                            onPress={() => {
                              setEditingId(null);
                              setEditContent('');
                            }}
                          />
                          <Button
                            label={m.timerSave}
                            size="sm"
                            loading={isLocked}
                            disabled={isLocked}
                            onPress={() => handleSaveEdit(update.id)}
                            testID={`project-update-save-${update.id}`}
                          />
                        </>
                      ) : (
                        <>
                          {onEditUpdate ? (
                            <Button
                              label={m.taskPortfolioEditUpdate}
                              variant="ghost"
                              size="sm"
                              onPress={() => {
                                setEmptyError(null);
                                setEditingId(update.id);
                                editContentRef.current = update.content;
                                setEditContent(update.content);
                              }}
                              testID={`project-update-edit-${update.id}`}
                            />
                          ) : null}
                          {onDeleteUpdate ? (
                            <Button
                              label={m.taskPortfolioDeleteUpdate}
                              variant="ghost"
                              size="sm"
                              onPress={() => {
                                setDeleteError(null);
                                setDeleting(update);
                              }}
                              testID={`project-update-delete-${update.id}`}
                            />
                          ) : null}
                        </>
                      )}
                    </View>
                  ) : null}
                </View>
              </Card>
            );
          })
        )}

        <Dialog
          visible={deleting !== null}
          title={m.taskPortfolioDeleteUpdate}
          description={m.taskPortfolioDeleteUpdateConfirm}
          confirmLabel={m.taskPortfolioDeleteUpdate}
          cancelLabel={m.commonCancel}
          destructive
          confirmLoading={isLocked}
          onCancel={() => {
            if (!isLocked) setDeleting(null);
          }}
          onConfirm={() => {
            const target = deleting;
            if (!target || !onDeleteUpdate) return;
            const epoch = scopeEpochRef.current;
            pendingEpochRef.current = epoch;
            setDeleteError(null);
            run(async () => {
              await onDeleteUpdate(target.id);
              if (epoch !== scopeEpochRef.current) return;
              setDeleting(null);
              if (editingId === target.id) setEditingId(null);
            });
          }}
          testID="project-update-delete-dialog"
        >
          {deleteError ? (
            <Banner
              tone="error"
              title={deleteError}
              testID="project-update-delete-error"
            />
          ) : null}
        </Dialog>
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowMeta: { flexDirection: 'row', alignItems: 'center' },
  actionsRow: { flexDirection: 'row', justifyContent: 'flex-end' },
});
