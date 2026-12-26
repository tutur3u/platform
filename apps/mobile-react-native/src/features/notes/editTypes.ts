import type React from 'react';
import type { Locale } from '../../l10n';
import type { ScreenStatus } from '../../ui';
import type {
  DocumentEditSaveState,
  DocumentEditabilityReport,
  DocumentLinkScheme,
  DocumentReadOnlyReason,
  DocumentStoredContent,
  StoredDocumentModel,
  TipTapDocumentNode,
  TipTapNode,
} from '../documents/editTypes';
import type { NoteLinkPickerSheetProps } from './NoteLinkPickerSheet';
import type { NoteTaskConversionSheetProps } from './NoteTaskConversionSheet';
import type {
  NoteLinkKind,
  NoteLinkKindPermissions,
  NoteLinkOption,
  NoteLinkSearchResponse,
  NoteTaskBoardOption,
  NoteTaskListOption,
} from './partsTypes';

/** Stored content accepted by the notes model: plain text or TipTap JSON doc. */
export type NoteStoredContent = DocumentStoredContent;

/** Reason the note body cannot currently be edited. */
export type NoteBodyReadOnlyReason =
  | 'locked'
  | 'no-permission'
  | 'no-editor-surface'
  | 'unsupported-formatting';

/** Lossless stored note model built on top of `documentModel`. */
export interface StoredNoteModel {
  readonly documentModel: StoredDocumentModel;
  readonly hasFormatting: boolean;
  readonly editability: DocumentEditabilityReport;
  readonly plainText: string;
}

/**
 * Exact server payload accepted by `PUT /api/v1/workspaces/:wsId/notes/[noteId]`
 * (`apps/web/src/app/api/v1/workspaces/[wsId]/notes/[noteId]/route.ts:23-32`).
 * Does not include document-only fields such as `name` or `base_updated_at`.
 */
export interface NoteUpdatePayload {
  readonly title?: string | null;
  readonly content?: TipTapDocumentNode;
  readonly archived?: boolean;
}

export type NoteEditSaveState = Exclude<DocumentEditSaveState, 'conflict'>;

export type NoteSaveResult =
  | { readonly status: 'saved'; readonly updatedAt?: string | null }
  | { readonly status: 'offline' }
  | { readonly status: 'failed' };

/** Exact 9 toolbar actions present in Flutter `NoteEditor` (`note_editor.dart:78-126`). */
export type NoteFormatActionId =
  | 'bold'
  | 'italic'
  | 'bullets'
  | 'numbers'
  | 'highlight'
  | 'checklist'
  | 'convertToTask'
  | 'insertTable'
  | 'insertLink';

export interface NoteToolbarSelectionState {
  readonly bold: boolean;
  readonly italic: boolean;
  readonly highlight: boolean;
  readonly listKind: 'bullet' | 'ordered' | 'task' | null;
  readonly link: boolean;
}

export const EMPTY_NOTE_TOOLBAR_SELECTION: NoteToolbarSelectionState = {
  bold: false,
  italic: false,
  highlight: false,
  listKind: null,
  link: false,
};

/** One checklist item extracted from a note (TipTap `taskItem` or plain markdown). */
export interface NoteChecklistItem {
  readonly key: string;
  readonly index: number;
  readonly path: readonly number[];
  readonly start: number;
  readonly length: number;
  readonly text: string;
  readonly checked: boolean;
}

/** Checklist line selected by the active cursor (matches Flutter `NoteChecklistSelection`). */
export interface NoteChecklistCursorSelection {
  readonly index: number;
  readonly path: readonly number[];
  readonly start: number;
  readonly length: number;
  readonly text: string;
  readonly checked: boolean;
}

/** Mention node attributes matching Flutter `notes_page_links.dart:133-140`. */
export interface NoteMentionAttrs {
  readonly entityId: string;
  readonly entityType: NoteLinkKind;
  readonly displayName: string;
  readonly workspaceId: string;
}

/** Mention target emitted on tap (matches Flutter `NoteMentionTarget`). */
export interface NoteMentionTarget {
  readonly id: string;
  readonly kind: NoteLinkKind;
  readonly workspaceId: string;
  readonly displayName: string;
}

/** Validated external or own-workspace link extracted from a note. */
export interface NoteExternalLinkItem {
  readonly key: string;
  readonly text: string;
  readonly href: string;
  readonly host: string | null;
  readonly displayTarget: string;
  readonly scheme: DocumentLinkScheme;
  readonly start: number;
  readonly length: number;
}

export type NoteLinkDialogMode = 'insert' | 'edit';

export interface NoteLinkDialogValue {
  readonly text: string;
  readonly href: string;
  readonly host: string | null;
  readonly displayTarget: string;
  readonly scheme: DocumentLinkScheme;
}

export type NoteEditorCommand =
  | {
      readonly id: number;
      readonly kind: 'format';
      readonly action: NoteFormatActionId;
    }
  | {
      readonly id: number;
      readonly kind: 'insert-table';
      readonly table: TipTapNode;
    }
  | {
      readonly id: number;
      readonly kind: 'insert-link';
      readonly text: string;
      readonly href: string;
    }
  | {
      readonly id: number;
      readonly kind: 'insert-mention';
      readonly attrs: NoteMentionAttrs;
    }
  | {
      readonly id: number;
      readonly kind: 'replace-checklist-with-task';
      readonly selection: NoteChecklistCursorSelection;
      readonly attrs: NoteMentionAttrs;
    };

/** Props passed to the injected rich-text writing surface (option b in DECISION.md). */
export interface NoteEditorSurfaceProps {
  readonly scopeKey: string;
  readonly noteId: string;
  readonly doc: TipTapDocumentNode;
  readonly readOnly: boolean;
  readonly placeholder: string;
  readonly cursorOffset: number;
  readonly onChangeDoc: (nextDoc: TipTapDocumentNode) => void;
  readonly onChangeCursor?: (offset: number) => void;
  readonly onSelectionStateChange?: (state: NoteToolbarSelectionState) => void;
  readonly onPressLink?: (link: NoteExternalLinkItem) => void;
  readonly onPressMention?: (target: NoteMentionTarget) => void;
  readonly pendingCommand?: NoteEditorCommand | null;
  readonly onCommandHandled?: (commandId: number) => void;
}

export type NoteEditorSurfaceRenderer = (
  props: NoteEditorSurfaceProps
) => React.ReactNode;

export interface NoteBodyEditabilityStatus {
  readonly editable: boolean;
  readonly reason: NoteBodyReadOnlyReason | null;
  readonly reasons: readonly DocumentReadOnlyReason[];
}

export interface NoteRichEditorScreenProps {
  /** Required account + workspace scope; resets state and drops drafts on change. */
  scopeKey: string;
  /** Required locked-note fence: when true, renders nothing and offers no actions. */
  locked: boolean;
  status: ScreenStatus;
  noteId: string | null;
  initialTitle?: string;
  initialContent?: NoteStoredContent | null;
  updatedAt?: string | null;
  archived?: boolean;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Whether the rich editor surface starts in edit mode when editable (default true). */
  initialEditing?: boolean;
  /** Controlled cursor offset for checklist-at-cursor selection. */
  cursorOffset?: number;
  /** Injected rich-text editor surface (option b in DECISION.md). */
  editorSurface?: NoteEditorSurfaceRenderer;
  workspaceId?: string | null;
  canView?: boolean;
  canEdit?: boolean;
  canArchive?: boolean;
  canDelete?: boolean;
  canViewLinks?: boolean;
  linkPermissions?: NoteLinkKindPermissions;
  /** Host-authorized workspace links shown in mentions and `NoteLinkPickerSheet`. */
  authorizedWorkspaceLinks?: readonly NoteLinkOption[];
  linkPickerStatus?: ScreenStatus;
  linkSearchResponse?: NoteLinkSearchResponse | null;
  onSearchNoteLinks?: NoteLinkPickerSheetProps['onSearch'];
  onRetryNoteLinks?: () => void;
  canViewBoards?: boolean;
  canCreateTasks?: boolean;
  taskConversionStatus?: ScreenStatus;
  taskBoards?: readonly NoteTaskBoardOption[];
  taskLists?: readonly NoteTaskListOption[];
  taskListsLoading?: boolean;
  taskListsError?: string | null;
  onLoadBoardLists?: NoteTaskConversionSheetProps['onLoadBoardLists'];
  onCreateTask?: NoteTaskConversionSheetProps['onCreateTask'];
  onRetryTaskBoards?: () => void;
  onSave?: (noteId: string, body: NoteUpdatePayload) => Promise<NoteSaveResult>;
  onOpenLink?: (href: string) => void | Promise<void>;
  /** Optional host resolver for own-workspace storage share file links. */
  onOpenWorkspaceFileLink?: (href: string) => void | Promise<void>;
  onOpenMention?: (target: NoteMentionTarget) => void | Promise<void>;
  onToggleArchive?: (
    noteId: string,
    nextArchived: boolean
  ) => void | Promise<void>;
  onDelete?: (noteId: string) => void | Promise<void>;
  onRetry?: () => void;
  onBack?: () => void;
}
