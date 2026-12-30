import { parseTimestamp } from '../../logic/shared/timestamp';
import type {
  DocumentPatchBody,
  TipTapDocumentNode,
} from '../documents/editTypes';
import {
  replaceTipTapChecklistItemWithTaskMention,
  togglePlainTextChecklistLine,
  toggleTipTapChecklistItem,
  updateTipTapExternalLink,
  validateNoteLinkUrl,
} from './noteChecklistAndLinks';
import {
  assessNoteTipTapEditability,
  parseStoredNote,
  plainTextToTipTapDoc,
  updateFormattedNoteDoc,
} from './noteModel';
import type {
  NoteChecklistCursorSelection,
  NoteUpdatePayload,
  StoredNoteModel,
} from './editTypes';

export const EMPTY_LOCKED_MODEL: StoredNoteModel = {
  documentModel: {
    kind: 'plain-text',
    text: '',
    raw: '',
    editability: { editable: false, reasons: [] },
  },
  hasFormatting: false,
  editability: { editable: false, reasons: [] },
  plainText: '',
};

export interface RetainedNoteSnapshot {
  readonly scopeKey: string;
  readonly noteId: string | null;
  readonly model: StoredNoteModel;
  readonly updatedAt: string | null;
}

export interface LastSavedNoteSnapshot {
  readonly identity: string;
  readonly updatedAt: string | null;
}

export function isOlderTimestamp(
  next: string | null | undefined,
  current: string | null | undefined
): boolean {
  const nextTime = parseTimestamp(next);
  const currentTime = parseTimestamp(current);
  if (!nextTime || !currentTime) return false;
  return nextTime.getTime() < currentTime.getTime();
}

export function encodeBodyToken(model: StoredNoteModel): string {
  if (model.documentModel.kind === 'plain-text') {
    return `p:${model.documentModel.text}`;
  }
  const prefix = model.documentModel.encoding === 'json-string' ? 's:' : 'o:';
  return `${prefix}${JSON.stringify(model.documentModel.doc)}`;
}

export function decodeBodyToken(
  token: string,
  fallback: StoredNoteModel
): StoredNoteModel {
  if (token.startsWith('p:')) {
    const text = token.slice(2);
    return {
      documentModel: {
        kind: 'plain-text',
        text,
        raw: text,
        editability: { editable: true, reasons: [] },
      },
      hasFormatting: false,
      editability: { editable: true, reasons: [] },
      plainText: text,
    };
  }
  if (token.startsWith('o:')) {
    try {
      const parsed = JSON.parse(token.slice(2)) as TipTapDocumentNode;
      return parseStoredNote(parsed);
    } catch {
      return fallback;
    }
  }
  if (token.startsWith('s:')) {
    return parseStoredNote(token.slice(2));
  }
  return fallback;
}

export function resolveRetainedNoteSnapshot(
  prev: RetainedNoteSnapshot,
  lastSaved: LastSavedNoteSnapshot,
  incoming: {
    readonly locked: boolean;
    readonly scopeKey: string;
    readonly noteId: string | null;
    readonly parsedIncoming: StoredNoteModel;
    readonly updatedAt: string | null;
  }
): RetainedNoteSnapshot {
  if (incoming.locked) {
    return {
      scopeKey: `${incoming.scopeKey}::locked`,
      noteId: null,
      model: EMPTY_LOCKED_MODEL,
      updatedAt: null,
    };
  }
  if (prev.scopeKey !== incoming.scopeKey) {
    return {
      scopeKey: incoming.scopeKey,
      noteId: incoming.noteId,
      model: incoming.parsedIncoming,
      updatedAt: incoming.updatedAt,
    };
  }
  if (incoming.noteId !== null) {
    const activeIdentity = `${incoming.scopeKey}:${incoming.noteId}`;
    const noteChanged = prev.noteId !== incoming.noteId;
    const savedAt =
      lastSaved.identity === activeIdentity ? lastSaved.updatedAt : null;
    if (noteChanged) {
      return {
        scopeKey: incoming.scopeKey,
        noteId: incoming.noteId,
        model: incoming.parsedIncoming,
        updatedAt: incoming.updatedAt,
      };
    }
    if (!isOlderTimestamp(incoming.updatedAt, savedAt)) {
      return {
        scopeKey: incoming.scopeKey,
        noteId: incoming.noteId,
        model: incoming.parsedIncoming,
        updatedAt: incoming.updatedAt ?? prev.updatedAt,
      };
    }
  }
  return prev;
}

export type NoteSavePatchOutcome =
  | { readonly kind: 'invalid' }
  | { readonly kind: 'empty' }
  | { readonly kind: 'payload'; readonly payload: NoteUpdatePayload };

export function buildNoteSavePayloadFromPatch(
  patchBody: DocumentPatchBody,
  allowBodySave: boolean
): NoteSavePatchOutcome {
  const hasTitleChange = typeof patchBody.name === 'string';
  const hasBodyChange = patchBody.content !== undefined;

  // Typed text that can no longer replace the body must not be sent or
  // called saved, while a title-only save still succeeds without `content`.
  if (hasBodyChange && !allowBodySave && !hasTitleChange) {
    return { kind: 'invalid' };
  }

  const payload: { title?: string; content?: TipTapDocumentNode } = {};
  if (hasTitleChange) {
    payload.title = patchBody.name!.trim();
  }

  if (hasBodyChange && allowBodySave && typeof patchBody.content === 'string') {
    const token = patchBody.content;
    if (token.startsWith('p:')) {
      // The server only takes documents, also for text without formatting.
      payload.content = plainTextToTipTapDoc(token.slice(2));
    } else if (token.startsWith('o:') || token.startsWith('s:')) {
      let doc: TipTapDocumentNode;
      try {
        doc = JSON.parse(token.slice(2)) as TipTapDocumentNode;
      } catch {
        return { kind: 'invalid' };
      }
      if (!assessNoteTipTapEditability(doc).editable) {
        return { kind: 'invalid' };
      }
      payload.content = doc;
    }
  }

  if (payload.title === undefined && payload.content === undefined) {
    return { kind: 'empty' };
  }

  return { kind: 'payload', payload };
}

export function encodePlainTextMutation(
  model: StoredNoteModel,
  nextText: string
): string | null {
  if (model.hasFormatting) return null;
  if (model.documentModel.kind === 'plain-text') {
    return `p:${nextText}`;
  }
  const nextDoc = plainTextToTipTapDoc(nextText);
  const prefix = model.documentModel.encoding === 'json-string' ? 's:' : 'o:';
  return `${prefix}${JSON.stringify(nextDoc)}`;
}

export function encodeTipTapDocMutation(
  model: StoredNoteModel,
  nextDoc: TipTapDocumentNode
): string | null {
  if (model.documentModel.kind !== 'tiptap') return null;
  const updated = updateFormattedNoteDoc(model, nextDoc);
  if (updated === model || !updated.editability.editable) return null;
  return encodeBodyToken(updated);
}

export function encodeChecklistToggleMutation(
  model: StoredNoteModel,
  index: number
): string | null {
  if (model.documentModel.kind === 'plain-text') {
    const nextText = togglePlainTextChecklistLine(
      model.documentModel.text,
      index
    );
    return nextText !== model.documentModel.text ? `p:${nextText}` : null;
  }
  if (!model.editability.editable) return null;
  const nextDoc = toggleTipTapChecklistItem(model.documentModel.doc, index);
  if (nextDoc === model.documentModel.doc) return null;
  const prefix = model.documentModel.encoding === 'json-string' ? 's:' : 'o:';
  return `${prefix}${JSON.stringify(nextDoc)}`;
}

export function encodeTaskConversionMutation(
  model: StoredNoteModel,
  selection: NoteChecklistCursorSelection,
  taskId: string,
  workspaceId: string
): string | null {
  if (model.documentModel.kind !== 'tiptap' || !model.editability.editable) {
    return null;
  }
  const nextDoc = replaceTipTapChecklistItemWithTaskMention(
    model.documentModel.doc,
    selection,
    taskId,
    workspaceId
  );
  if (nextDoc === model.documentModel.doc) return null;
  const prefix = model.documentModel.encoding === 'json-string' ? 's:' : 'o:';
  return `${prefix}${JSON.stringify(nextDoc)}`;
}

export function encodeExternalLinkUpdateMutation(
  model: StoredNoteModel,
  target: {
    readonly start: number;
    readonly length: number;
    readonly oldHref: string;
  },
  next: { readonly text: string; readonly href: string },
  workspaceId: string | null
): string | null {
  const validated = validateNoteLinkUrl(next.href, {
    workspaceId,
    allowEmpty: false,
    autoPrefixHttps: true,
  });
  if (validated.kind !== 'valid') return null;
  if (model.documentModel.kind !== 'tiptap' || !model.editability.editable) {
    return null;
  }
  const nextDoc = updateTipTapExternalLink(
    model.documentModel.doc,
    target,
    next,
    { workspaceId }
  );
  if (nextDoc === model.documentModel.doc) return null;
  const prefix = model.documentModel.encoding === 'json-string' ? 's:' : 'o:';
  return `${prefix}${JSON.stringify(nextDoc)}`;
}
