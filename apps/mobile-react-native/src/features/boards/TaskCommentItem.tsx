import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Banner,
  Button,
  IconButton,
  Text,
  TextArea,
  useTheme,
} from '../../ui';
import { TaskCommentBody } from './TaskCommentBody';
import {
  formatHistoryTimestamp,
  resolvePersonDisplayName,
} from './taskHistoryLogic';
import type { TaskComment } from './taskHistoryTypes';

const COMMENT_MAX_LENGTH = 65536;

export interface TaskCommentItemProps {
  comment: TaskComment;
  divided: boolean;
  locale: Locale;
  enabled: boolean;
  offline: boolean;
  showEditButton: boolean;
  showDeleteButton: boolean;
  isEditing: boolean;
  isBusy: boolean;
  /** It was deleted elsewhere, and only the typed text is left. */
  isGone: boolean;
  /** Its newer text, while an older one is being changed. */
  changedBody: string | null;
  editDraft: string;
  editError: string | null;
  editLocked: boolean;
  onStartEdit: () => void;
  onChangeEditDraft: (text: string) => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onRequestDelete: () => void;
  onOpenLink?: (url: string) => void;
}

export function TaskCommentItem({
  comment,
  divided,
  locale,
  enabled,
  offline,
  showEditButton,
  showDeleteButton,
  isEditing,
  isBusy,
  isGone,
  changedBody,
  editDraft,
  editError,
  editLocked,
  onStartEdit,
  onChangeEditDraft,
  onCancelEdit,
  onSaveEdit,
  onRequestDelete,
  onOpenLink,
}: TaskCommentItemProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const authorName = resolvePersonDisplayName(
    comment.author,
    comment.externalAuthor,
    m.taskCollabUnknownUser
  );
  const timestamp = formatHistoryTimestamp(comment.createdAt, locale);
  const meta = [timestamp, comment.editedAt ? m.taskCollabEdited : null]
    .filter((part): part is string => Boolean(part))
    .join(' · ');

  return (
    <View
      testID={`task-comment-${comment.id}`}
      style={{
        paddingHorizontal: theme.space['4'],
        paddingVertical: theme.space['3'],
        gap: theme.space['2'],
        borderTopWidth: divided ? StyleSheet.hairlineWidth : 0,
        borderTopColor: theme.colors.border,
      }}
    >
      <View style={[styles.headerRow, { gap: theme.space['2'] }]}>
        <Avatar name={authorName} uri={comment.author?.avatarUrl} size={28} />
        <View style={styles.flex}>
          <Text variant="ui-sm" numberOfLines={1}>
            {authorName}
          </Text>
          {meta.length > 0 ? (
            <Text variant="small" tone="muted" numberOfLines={1}>
              {meta}
            </Text>
          ) : null}
        </View>
        {showEditButton ? (
          <IconButton
            testID={`task-comment-edit-${comment.id}`}
            icon="create-outline"
            size={18}
            accessibilityLabel={m.commonEdit}
            disabled={!enabled || offline || isBusy}
            onPress={onStartEdit}
          />
        ) : null}
        {showDeleteButton ? (
          <IconButton
            testID={`task-comment-delete-${comment.id}`}
            icon="trash-outline"
            size={18}
            accessibilityLabel={m.commonDelete}
            disabled={!enabled || offline || isBusy}
            onPress={onRequestDelete}
          />
        ) : null}
      </View>

      {isEditing ? (
        <View style={{ gap: theme.space['2'] }}>
          {changedBody !== null ? (
            <View
              testID={`task-comment-changed-${comment.id}`}
              style={{ gap: theme.space['1'] }}
            >
              <Text variant="small" tone="muted">
                {m.taskCollabCommentChangedTo}
              </Text>
              <TaskCommentBody
                body={changedBody}
                locale={locale}
                commentId={comment.id}
                onOpenLink={onOpenLink}
              />
            </View>
          ) : null}
          {isGone || editError ? (
            <Banner
              testID={`task-comment-edit-error-${comment.id}`}
              tone="error"
              title={isGone ? m.taskCollabCommentGone : (editError ?? '')}
            />
          ) : null}
          <TextArea
            testID={`task-comment-edit-input-${comment.id}`}
            value={editDraft}
            onChangeText={onChangeEditDraft}
            placeholder={m.taskCollabCommentPlaceholder}
            maxLength={COMMENT_MAX_LENGTH}
            editable={enabled && !offline && !editLocked}
            minHeight={84}
          />
          <View style={[styles.actionsRow, { gap: theme.space['2'] }]}>
            <Button
              testID={`task-comment-edit-cancel-${comment.id}`}
              label={m.commonCancel}
              variant="ghost"
              size="sm"
              disabled={editLocked}
              onPress={onCancelEdit}
            />
            <Button
              testID={`task-comment-edit-save-${comment.id}`}
              label={m.commonSave}
              size="sm"
              loading={editLocked}
              disabled={
                !enabled ||
                offline ||
                isGone ||
                editLocked ||
                editDraft.trim().length === 0
              }
              onPress={onSaveEdit}
            />
          </View>
        </View>
      ) : (
        <TaskCommentBody
          body={comment.body}
          locale={locale}
          commentId={comment.id}
          onOpenLink={onOpenLink}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
});
