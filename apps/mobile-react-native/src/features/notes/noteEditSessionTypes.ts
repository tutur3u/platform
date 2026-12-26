import type { Locale } from '../../l10n';
import type {
  DocumentReadOnlyReason,
  TipTapDocumentNode,
} from '../documents/editTypes';
import type {
  NoteBodyReadOnlyReason,
  NoteChecklistCursorSelection,
  NoteEditSaveState,
  NoteSaveResult,
  NoteStoredContent,
  NoteUpdatePayload,
  StoredNoteModel,
} from './editTypes';

export interface UseNoteEditSessionOptions {
  /** Required account + workspace scope; resets state and ignores late answers on change. */
  scopeKey: string;
  /** Active note id; resets state on note change and survives transient `null` reloads. */
  noteId: string | null;
  /** Required locked-note fence: when true, exposes nothing, edits nothing, saves nothing. */
  locked: boolean;
  /** Active workspace id; allows own-workspace file links when editing links. */
  workspaceId?: string | null;
  initialTitle: string;
  initialContent: NoteStoredContent | null | undefined;
  /** Server `updated_at` used only to reject older reload answers (never sent in PUT body). */
  updatedAt?: string | null;
  /** Whether the host injected a rich-text `editorSurface` for formatted notes. */
  hasEditorSurface: boolean;
  offline?: boolean;
  /** Host permission for editing; defaults to false and is evaluated on every render. */
  canEdit?: boolean;
  locale?: Locale;
  onSave?: (noteId: string, body: NoteUpdatePayload) => Promise<NoteSaveResult>;
  onBack?: () => void;
}

export interface NoteEditSessionResult {
  readonly effectiveNoteId: string | null;
  readonly model: StoredNoteModel;
  readonly title: string;
  readonly plainText: string;
  readonly unmergeableBodyDraft: string | null;
  readonly canEditTitle: boolean;
  readonly canEditBody: boolean;
  readonly canSave: boolean;
  readonly isBodyReadOnly: boolean;
  readonly bodyReadOnlyReason: NoteBodyReadOnlyReason | null;
  readonly readOnlyReasons: readonly DocumentReadOnlyReason[];
  readonly isDirty: boolean;
  readonly isSaving: boolean;
  readonly saveState: NoteEditSaveState;
  readonly saveError: string | null;
  readonly leaveDialogOpen: boolean;
  readonly setTitle: (nextTitle: string) => void;
  readonly setPlainText: (nextText: string) => void;
  readonly setTipTapDoc: (nextDoc: TipTapDocumentNode) => void;
  readonly discardUnmergeableBodyDraft: () => void;
  readonly toggleChecklistItem: (index: number) => void;
  readonly getSelectedChecklistItem: (
    cursorOffset: number
  ) => NoteChecklistCursorSelection | null;
  readonly applyTaskConversion: (
    selection: NoteChecklistCursorSelection,
    taskId: string,
    workspaceId: string
  ) => void;
  readonly updateExternalLink: (
    target: {
      readonly start: number;
      readonly length: number;
      readonly oldHref: string;
    },
    next: { readonly text: string; readonly href: string }
  ) => void;
  readonly save: () => Promise<boolean>;
  readonly requestLeave: () => void;
  readonly confirmLeave: () => void;
  readonly cancelLeave: () => void;
}
