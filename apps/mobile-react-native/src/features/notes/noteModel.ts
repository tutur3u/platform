import {
  assessTipTapDocumentEditability,
  deepCloneJsonValue,
  extractDocumentPlainText,
  parseStoredDocument,
  serializeStoredDocument,
  updatePlainTextDocument,
  updateTipTapDocument,
} from '../documents/documentModel';
import { isPlainObject } from '../documents/documentEditability';
import type {
  DocumentEditabilityReport,
  DocumentReadOnlyReason,
  TipTapDocumentNode,
  TipTapNode,
} from '../documents/editTypes';
import type {
  NoteBodyEditabilityStatus,
  NoteStoredContent,
  StoredNoteModel,
} from './editTypes';

const NOTE_EXTRA_MENTION_TYPES = new Set([
  'event',
  'finance',
  'note',
  'meeting',
]);

/** Default highlight hex used by Flutter `NoteEditor` (`note_editor.dart:67`). */
export const NOTE_DEFAULT_HIGHLIGHT_HEX = '#fff59d';

/**
 * Returns true only when `doc` is a TipTap document made exclusively of plain
 * paragraphs with plain text and zero attributes, marks, or extra fields.
 * Such a note carries no formatting and can safely be edited in a plain field.
 */
export function isPlainTipTapDocument(doc: TipTapDocumentNode): boolean {
  if (!isPlainObject(doc) || doc.type !== 'doc') return false;
  for (const key of Object.keys(doc)) {
    if (key !== 'type' && key !== 'content') return false;
  }
  if (doc.content === undefined) return true;
  if (!Array.isArray(doc.content)) return false;

  for (let i = 0; i < doc.content.length; i += 1) {
    const block = doc.content[i];
    if (!isPlainObject(block) || block.type !== 'paragraph') return false;
    for (const key of Object.keys(block)) {
      if (key !== 'type' && key !== 'content') return false;
    }
    if (block.content === undefined) continue;
    if (!Array.isArray(block.content)) return false;

    for (let j = 0; j < block.content.length; j += 1) {
      const inline = block.content[j];
      if (!isPlainObject(inline) || inline.type !== 'text') return false;
      if (typeof inline.text !== 'string') return false;
      for (const key of Object.keys(inline)) {
        if (key !== 'type' && key !== 'text') return false;
      }
    }
  }
  return true;
}

/**
 * Converts a plain-paragraph TipTap document (without formatting) back to plain
 * text as the exact inverse of `plainTextToTipTapDoc`: one line per paragraph,
 * joined with `\n`, preserving empty lines at the start, middle, and end.
 */
export function plainTipTapDocToPlainText(doc: TipTapDocumentNode): string {
  const blocks = Array.isArray(doc.content) ? doc.content : [];
  if (blocks.length === 0) return '';
  return blocks
    .map((block) => {
      if (!isPlainObject(block) || !Array.isArray(block.content)) return '';
      let line = '';
      for (let i = 0; i < block.content.length; i += 1) {
        const inline = block.content[i];
        if (
          isPlainObject(inline) &&
          inline.type === 'text' &&
          typeof inline.text === 'string'
        ) {
          line += inline.text;
        }
      }
      return line;
    })
    .join('\n');
}

/**
 * Converts plain text lines into a plain-paragraph TipTap document matching
 * the server schema (`PUT /api/v1/workspaces/:wsId/notes/[noteId]`).
 */
export function plainTextToTipTapDoc(text: string): TipTapDocumentNode {
  if (text.length === 0) {
    return { type: 'doc', content: [] };
  }
  const lines = text.split(/\r?\n/);
  const content: TipTapNode[] = lines.map((line) =>
    line.length > 0
      ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
      : { type: 'paragraph' }
  );
  return { type: 'doc', content };
}

function resolveNodeAtPath(doc: TipTapDocumentNode, path: string): unknown {
  if (path === 'doc') return doc;
  const segments = path.replace(/^doc\./, '').split('.');
  let current: unknown = doc;
  for (const segment of segments) {
    const bracketMatch = /^([a-zA-Z]+)\[(\d+)\]$/.exec(segment);
    if (bracketMatch) {
      const prop = bracketMatch[1];
      const idx = Number.parseInt(bracketMatch[2] ?? '', 10);
      if (!prop || !isPlainObject(current)) return undefined;
      const list = current[prop];
      if (!Array.isArray(list)) return undefined;
      current = list[idx];
    } else {
      if (!isPlainObject(current)) return undefined;
      current = current[segment];
    }
  }
  return current;
}

function isAllowedNoteSpecificReason(
  doc: TipTapDocumentNode,
  reason: DocumentReadOnlyReason
): boolean {
  if (reason.code !== 'unsupported-attribute') return false;

  if (reason.detail.startsWith('mention.entityType=')) {
    const entityType = reason.detail.slice('mention.entityType='.length);
    return NOTE_EXTRA_MENTION_TYPES.has(entityType);
  }

  if (reason.detail === 'highlight.color') {
    const mark = resolveNodeAtPath(doc, reason.path);
    if (
      isPlainObject(mark) &&
      mark.type === 'highlight' &&
      isPlainObject(mark.attrs) &&
      typeof mark.attrs.color === 'string'
    ) {
      return (
        mark.attrs.color.trim().toLowerCase() === NOTE_DEFAULT_HIGHLIGHT_HEX
      );
    }
  }

  return false;
}

/**
 * Assesses whether a TipTap note can be edited without losing any block, mark,
 * attribute, or unknown field. Builds directly on `assessTipTapDocumentEditability`
 * and adds only the two Flutter Notes-specific values (`event`/`finance`/`note`/`meeting`
 * mentions and `#FFF59D` highlight). Any unknown field or unsupported node stays read-only.
 */
export function assessNoteTipTapEditability(
  doc: TipTapDocumentNode
): DocumentEditabilityReport {
  const base = assessTipTapDocumentEditability(doc);
  if (base.editable) return base;

  const remaining = base.reasons.filter(
    (reason) => !isAllowedNoteSpecificReason(doc, reason)
  );
  return {
    editable: remaining.length === 0,
    reasons: remaining,
  };
}

/**
 * Parses stored note content into a lossless model.
 * Plain text stays plain text; formatted TipTap notes preserve every block,
 * mark, attribute, and unknown field verbatim. Never parses or emits HTML.
 */
export function parseStoredNote(
  raw: NoteStoredContent | null | undefined
): StoredNoteModel {
  const documentModel = parseStoredDocument(raw);

  if (documentModel.kind === 'plain-text') {
    return {
      documentModel,
      hasFormatting: false,
      editability: documentModel.editability,
      plainText: documentModel.text,
    };
  }

  const editability = assessNoteTipTapEditability(documentModel.doc);
  const hasFormatting = !isPlainTipTapDocument(documentModel.doc);
  return {
    documentModel: {
      ...documentModel,
      editability,
    },
    hasFormatting,
    editability,
    plainText: hasFormatting
      ? extractDocumentPlainText(documentModel)
      : plainTipTapDocToPlainText(documentModel.doc),
  };
}

/**
 * Determines whether the note body can be edited.
 * - A plain note (no formatting) can be edited in a plain field even without `editorSurface`.
 * - A formatted note can be edited ONLY when `editorSurface` is provided AND every
 *   block, mark, attribute, and unknown field survives.
 */
export function getNoteBodyEditability(
  model: StoredNoteModel,
  options: {
    readonly locked: boolean;
    readonly canEdit: boolean;
    readonly hasEditorSurface: boolean;
    readonly noteId: string | null;
  }
): NoteBodyEditabilityStatus {
  if (options.locked) {
    return { editable: false, reason: 'locked', reasons: [] };
  }
  if (!options.canEdit || options.noteId === null) {
    return { editable: false, reason: 'no-permission', reasons: [] };
  }
  if (!model.hasFormatting) {
    return { editable: true, reason: null, reasons: [] };
  }
  if (!model.editability.editable) {
    return {
      editable: false,
      reason: 'unsupported-formatting',
      reasons: model.editability.reasons,
    };
  }
  if (!options.hasEditorSurface) {
    return { editable: false, reason: 'no-editor-surface', reasons: [] };
  }
  return { editable: true, reason: null, reasons: [] };
}

/**
 * Updates a note's plain text ONLY when the note has no formatting.
 * A note with formatting is never overwritten with plain text.
 */
export function updatePlainTextNote(
  model: StoredNoteModel,
  nextText: string
): StoredNoteModel {
  if (model.hasFormatting) return model;

  if (model.documentModel.kind === 'plain-text') {
    const nextDocumentModel = updatePlainTextDocument(
      model.documentModel,
      nextText
    );
    if (nextDocumentModel === model.documentModel) return model;
    return {
      ...model,
      documentModel: nextDocumentModel,
      plainText: nextText,
    };
  }

  const nextDoc = plainTextToTipTapDoc(nextText);
  const nextDocumentModel = updateTipTapDocument(model.documentModel, nextDoc);
  return {
    documentModel: nextDocumentModel,
    hasFormatting: false,
    editability: nextDocumentModel.editability,
    plainText: nextText,
  };
}

/**
 * Updates a TipTap note's AST only when the note is editable without loss.
 */
export function updateFormattedNoteDoc(
  model: StoredNoteModel,
  nextDoc: TipTapDocumentNode
): StoredNoteModel {
  if (model.documentModel.kind !== 'tiptap') return model;
  if (!model.editability.editable) return model;

  const cloned = deepCloneJsonValue(nextDoc);
  const nextEditability = assessNoteTipTapEditability(cloned);
  const nextDocumentModel = {
    ...model.documentModel,
    untouched: false,
    doc: cloned,
    editability: nextEditability,
  };

  const hasFormatting = !isPlainTipTapDocument(cloned);
  return {
    documentModel: nextDocumentModel,
    hasFormatting,
    editability: nextEditability,
    plainText: hasFormatting
      ? extractDocumentPlainText(nextDocumentModel)
      : plainTipTapDocToPlainText(cloned),
  };
}

/**
 * Produces `content` for saving ONLY when the body is allowed to be edited
 * without loss. Read-only formatted notes never emit `content`.
 */
export function serializeNoteContentForSave(
  model: StoredNoteModel,
  canEditBody: boolean
):
  | { readonly ok: true; readonly content: NoteStoredContent }
  | { readonly ok: false; readonly reason: 'read-only' } {
  if (!canEditBody) {
    return { ok: false, reason: 'read-only' };
  }
  if (model.hasFormatting && !model.editability.editable) {
    return { ok: false, reason: 'read-only' };
  }
  return {
    ok: true,
    content: serializeStoredDocument(model.documentModel),
  };
}

/**
 * Builds the default 3x3 TipTap table with header row inserted by Flutter
 * `NoteEditor._newTable` (`note_editor.dart:30-47`).
 */
export function buildDefaultNoteTableNode(): TipTapNode {
  return {
    type: 'table',
    content: [0, 1, 2].map((row) => ({
      type: 'tableRow',
      content: [0, 1, 2].map(() => ({
        type: row === 0 ? 'tableHeader' : 'tableCell',
        content: [{ type: 'paragraph', content: [] }],
      })),
    })),
  };
}
