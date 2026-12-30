import React from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Banner, Button, Card, Text, TextArea, TextField } from '../../ui';
import { DocumentSaveStatusBar } from '../documents/DocumentEditChrome';
import type { TipTapDocumentNode } from '../documents/editTypes';
import { NoteChecklistPanel } from './NoteChecklistPanel';
import { NoteLinksPanel } from './NoteLinksPanel';
import type {
  NoteBodyReadOnlyReason,
  NoteChecklistCursorSelection,
  NoteChecklistItem,
  NoteEditSaveState,
  NoteEditorCommand,
  NoteEditorSurfaceRenderer,
  NoteExternalLinkItem,
  NoteMentionTarget,
  NoteToolbarSelectionState,
  StoredNoteModel,
} from './editTypes';

const MAX_NOTE_TITLE_LENGTH = 255;

export interface NoteEditorBodyProps {
  scopeKey: string;
  noteId: string | null;
  locked: boolean;
  locale: Locale;
  model: StoredNoteModel;
  title: string;
  plainText: string;
  unmergeableBodyDraft: string | null;
  canEdit: boolean;
  canEditTitle: boolean;
  canEditBody: boolean;
  canSave: boolean;
  bodyReadOnlyReason: NoteBodyReadOnlyReason | null;
  editing: boolean;
  anyLocked: boolean;
  isSaving: boolean;
  saveState: NoteEditSaveState;
  saveError: string | null;
  actionError: string | null;
  linkError: string | null;
  showReadOnlyFormattedBanner: boolean;
  checklistNotice: string | null;
  checklistItems: readonly NoteChecklistItem[];
  activeChecklistIndex: number | null;
  canConvertToTask: boolean;
  externalLinks: readonly NoteExternalLinkItem[];
  mentions: readonly NoteMentionTarget[];
  cursorOffset: number;
  pendingCommand: NoteEditorCommand | null;
  editorSurface?: NoteEditorSurfaceRenderer;
  onChangeTitle: (nextTitle: string) => void;
  onChangePlainText: (nextText: string) => void;
  onChangeTipTapDoc: (nextDoc: TipTapDocumentNode) => void;
  onDiscardUnmergeableBodyDraft: () => void;
  onChangeCursor: (offset: number) => void;
  onSelectionStateChange: (state: NoteToolbarSelectionState) => void;
  onCommandHandled: (commandId: number) => void;
  onToggleChecklistItem: (index: number) => void;
  onConvertChecklistItem: (selection: NoteChecklistCursorSelection) => void;
  onPressExternalLink: (link: NoteExternalLinkItem) => void;
  onPressMention?: (target: NoteMentionTarget) => void;
  onSave: () => void;
}

/**
 * Main scrollable body of `NoteRichEditorScreen`: banners, title field,
 * plain-text input OR injected `editorSurface` OR read-only preview,
 * checklist panel, links panel, and Save button.
 */
export function NoteEditorBody({
  scopeKey,
  noteId,
  locked,
  locale,
  model,
  title,
  plainText,
  unmergeableBodyDraft,
  canEdit,
  canEditTitle,
  canEditBody,
  canSave,
  bodyReadOnlyReason,
  editing,
  anyLocked,
  isSaving,
  saveState,
  saveError,
  actionError,
  linkError,
  showReadOnlyFormattedBanner,
  checklistNotice,
  checklistItems,
  activeChecklistIndex,
  canConvertToTask,
  externalLinks,
  mentions,
  cursorOffset,
  pendingCommand,
  editorSurface,
  onChangeTitle,
  onChangePlainText,
  onChangeTipTapDoc,
  onDiscardUnmergeableBodyDraft,
  onChangeCursor,
  onSelectionStateChange,
  onCommandHandled,
  onToggleChecklistItem,
  onConvertChecklistItem,
  onPressExternalLink,
  onPressMention,
  onSave,
}: NoteEditorBodyProps) {
  const m = getMessages(locale);

  if (locked) {
    return null;
  }

  const hasEditorSurface = typeof editorSurface === 'function';

  return (
    <>
      {showReadOnlyFormattedBanner ? (
        <Banner
          testID="note-readonly-formatted-banner"
          tone="info"
          icon="lock-closed-outline"
          title={
            bodyReadOnlyReason === 'unsupported-formatting'
              ? m.notesReadOnlyUnsupportedTitle
              : m.notesReadOnlyEditorUnavailableTitle
          }
          description={
            bodyReadOnlyReason === 'unsupported-formatting'
              ? m.notesReadOnlyUnsupportedDescription
              : m.notesReadOnlyEditorUnavailableDescription
          }
        />
      ) : null}

      {unmergeableBodyDraft !== null ? (
        <>
          <Banner
            testID="note-unmergeable-draft-banner"
            tone="warning"
            title={m.officeConflictTitle}
            description={m.officeConflictDescription}
            actionLabel={m.officeDiscard}
            onAction={onDiscardUnmergeableBodyDraft}
          />
          <Card testID="note-unmergeable-draft-card">
            <Text
              testID="note-unmergeable-draft-text"
              variant="body"
              selectable
            >
              {unmergeableBodyDraft}
            </Text>
          </Card>
        </>
      ) : null}

      {actionError ? (
        <Banner testID="note-action-error" tone="error" title={actionError} />
      ) : null}

      {linkError ? (
        <Banner
          testID="note-link-refused-banner"
          tone="error"
          title={linkError}
        />
      ) : null}

      {checklistNotice ? (
        <Banner
          testID="note-checklist-notice"
          tone="warning"
          title={checklistNotice}
        />
      ) : null}

      <DocumentSaveStatusBar
        locale={locale}
        saveState={saveState}
        saveError={saveError}
        isUnsupportedReadOnly={false}
        onRetrySave={onSave}
      />

      <TextField
        testID="note-title-input"
        label={m.notesTitlePlaceholder}
        value={title}
        onChangeText={onChangeTitle}
        placeholder={m.notesTitlePlaceholder}
        maxLength={MAX_NOTE_TITLE_LENGTH}
        editable={canEditTitle && !anyLocked}
      />

      {!model.hasFormatting ? (
        <TextArea
          testID="note-body-plain-input"
          label={m.notesTitle}
          value={plainText}
          onChangeText={onChangePlainText}
          placeholder={m.notesStartWriting}
          editable={canEditBody && !anyLocked}
          minHeight={180}
        />
      ) : hasEditorSurface &&
        model.documentModel.kind === 'tiptap' &&
        noteId !== null ? (
        <View testID="note-editor-surface-host">
          {editorSurface({
            scopeKey,
            noteId,
            doc: model.documentModel.doc,
            readOnly: !canEditBody || !editing || anyLocked,
            placeholder: m.notesStartWriting,
            cursorOffset,
            onChangeDoc: canEditBody ? onChangeTipTapDoc : () => undefined,
            onChangeCursor,
            onSelectionStateChange,
            onPressLink: onPressExternalLink,
            onPressMention,
            pendingCommand,
            onCommandHandled,
          })}
        </View>
      ) : (
        <Card testID="note-body-readonly-view">
          <Text variant="body">
            {plainText.length > 0 ? plainText : m.notesEmpty}
          </Text>
        </Card>
      )}

      <NoteChecklistPanel
        scopeKey={scopeKey}
        noteId={noteId}
        locked={locked}
        items={checklistItems}
        readOnly={
          !canEditBody || (model.hasFormatting && !editing) || anyLocked
        }
        activeCursorIndex={activeChecklistIndex}
        canConvertToTask={canConvertToTask}
        locale={locale}
        onToggleItem={onToggleChecklistItem}
        onConvertItem={onConvertChecklistItem}
      />

      <NoteLinksPanel
        scopeKey={scopeKey}
        noteId={noteId}
        locked={locked}
        externalLinks={externalLinks}
        mentions={mentions}
        locale={locale}
        onPressExternalLink={onPressExternalLink}
        onPressMention={onPressMention}
      />

      {canEdit ? (
        <Button
          testID="note-save-button"
          label={m.commonSave}
          loading={isSaving}
          disabled={!canSave || anyLocked || !canEditTitle}
          onPress={() => {
            void onSave();
          }}
          fullWidth
        />
      ) : null}
    </>
  );
}
