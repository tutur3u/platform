import type { SorbetHueName } from '../../ui';

/** Supported formatting swatch hues — matches Flutter `documentSwatchHues` and APP Sorbet hues. */
export type DocumentSwatchHue = Extract<
  SorbetHueName,
  'yellow' | 'orange' | 'red' | 'pink' | 'purple' | 'blue' | 'green' | 'gray'
>;

export type DocumentColorChannel = 'highlight' | 'text';

export type DocumentTextAlignment = 'left' | 'center' | 'right';

export type DocumentInsertKind =
  | 'table'
  | 'image'
  | 'camera'
  | 'video'
  | 'file'
  | 'mention';

/** Every formatting control present in Flutter `documentFormatGroups` (`document_format_actions.dart`). */
export type DocumentFormatActionId =
  | 'undo'
  | 'redo'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strike'
  | 'code'
  | 'subscript'
  | 'superscript'
  | 'highlight'
  | 'textColor'
  | 'bullets'
  | 'numbers'
  | 'checklist'
  | 'quote'
  | 'codeBlock'
  | 'outdent'
  | 'indent'
  | 'alignLeft'
  | 'alignCenter'
  | 'alignRight'
  | 'link'
  | 'divider';

export type DocumentToolbarItemId =
  | DocumentFormatActionId
  | `insert:${DocumentInsertKind}`;

export interface DocumentToolbarSelectionState {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly headingLevel: 1 | 2 | 3 | null;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly strike: boolean;
  readonly code: boolean;
  readonly subscript: boolean;
  readonly superscript: boolean;
  readonly highlight: boolean;
  readonly textColor: boolean;
  readonly listKind: 'bullet' | 'ordered' | 'task' | null;
  readonly blockquote: boolean;
  readonly codeBlock: boolean;
  readonly align: DocumentTextAlignment | null;
  readonly link: boolean;
}

export interface TipTapMark {
  readonly type: string;
  readonly attrs?: Readonly<Record<string, unknown>>;
  readonly [key: string]: unknown;
}

export interface TipTapNode {
  readonly type: string;
  readonly attrs?: Readonly<Record<string, unknown>>;
  readonly text?: string;
  readonly marks?: readonly TipTapMark[];
  readonly content?: readonly TipTapNode[];
  readonly [key: string]: unknown;
}

export interface TipTapDocumentNode extends TipTapNode {
  readonly type: 'doc';
}

export type StoredDocumentEncoding = 'json-string' | 'json-object';

export type DocumentReadOnlyReasonCode =
  | 'unsupported-node'
  | 'unsupported-mark'
  | 'unsupported-attribute'
  | 'unknown-field'
  | 'malformed-node';

export interface DocumentReadOnlyReason {
  readonly code: DocumentReadOnlyReasonCode;
  readonly path: string;
  readonly detail: string;
}

export interface DocumentEditabilityReport {
  readonly editable: boolean;
  readonly reasons: readonly DocumentReadOnlyReason[];
}

export interface PlainTextStoredDocument {
  readonly kind: 'plain-text';
  readonly text: string;
  readonly raw: string;
  readonly editability: DocumentEditabilityReport;
}

export interface TipTapStoredDocument {
  readonly kind: 'tiptap';
  readonly encoding: StoredDocumentEncoding;
  readonly raw: string | null;
  readonly untouched: boolean;
  readonly doc: TipTapDocumentNode;
  readonly editability: DocumentEditabilityReport;
}

export type StoredDocumentModel =
  | PlainTextStoredDocument
  | TipTapStoredDocument;

export type DocumentStoredContent = string | TipTapDocumentNode;

export type SerializeForSaveResult =
  | { readonly ok: true; readonly content: DocumentStoredContent }
  | {
      readonly ok: false;
      readonly reason: 'read-only';
      readonly reasons: readonly DocumentReadOnlyReason[];
    };

export type DocumentLinkScheme =
  | 'https'
  | 'http'
  | 'mailto'
  | 'tel'
  | 'workspace-file';

export type DocumentLinkValidationResult =
  | { readonly kind: 'clear' }
  | {
      readonly kind: 'valid';
      readonly scheme: DocumentLinkScheme;
      readonly host: string | null;
      readonly displayTarget: string;
      readonly href: string;
    }
  | { readonly kind: 'invalid'; readonly address: string };

/** Mention entity groups matching Flutter `DocumentMentionType` (`document_mentions.dart`). */
export type DocumentMentionType =
  | 'user'
  | 'workspace'
  | 'project'
  | 'task'
  | 'date';

export interface DocumentMentionOption {
  readonly id: string;
  readonly label: string;
  readonly type: DocumentMentionType;
  readonly subtitle?: string | null;
  readonly avatarUrl?: string | null;
  readonly displayNumber?: number | null;
  readonly priority?: string | null;
  readonly workspaceId?: string | null;
  readonly listColor?: string | null;
  readonly assignees?: readonly Readonly<Record<string, unknown>>[] | null;
}

export interface DocumentMentionAttrs {
  readonly userId: string | null;
  readonly entityId: string;
  readonly entityType: DocumentMentionType;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly subtitle: string | null;
  readonly priority: string | null;
  readonly listColor: string | null;
  readonly assignees: string | null;
  readonly workspaceId: string | null;
}

export type DocumentEditSaveState =
  | 'idle'
  | 'saving'
  | 'saved'
  | 'offline'
  | 'failed'
  | 'conflict';

/**
 * Strict PATCH payload accepted by `PATCH /api/v1/workspaces/:wsId/documents/:documentId`
 * (`apps/web/src/lib/documents/payload.ts:20-31`). Unknown fields are refused by the server.
 */
export interface DocumentPatchBody {
  readonly name?: string | null;
  readonly content?: DocumentStoredContent;
  readonly is_public?: boolean;
  readonly base_updated_at?: string;
}

export type DocumentSaveResult =
  | { readonly status: 'saved'; readonly updatedAt?: string | null }
  | { readonly status: 'conflict'; readonly serverUpdatedAt?: string | null }
  | { readonly status: 'offline' }
  | { readonly status: 'failed'; readonly message?: string | null };
