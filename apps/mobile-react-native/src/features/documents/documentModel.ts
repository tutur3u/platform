import {
  assessTipTapDocumentEditability,
  isPlainObject,
} from './documentEditability';
import type {
  DocumentStoredContent,
  PlainTextStoredDocument,
  SerializeForSaveResult,
  StoredDocumentModel,
  TipTapDocumentNode,
  TipTapNode,
  TipTapStoredDocument,
} from './editTypes';

export { assessTipTapDocumentEditability };

function setSafeProperty(
  target: Record<string, unknown>,
  key: string,
  value: unknown
): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/**
 * Iterative deep clone for arbitrary JSON values so very long or deeply nested
 * documents preserve every key (including `__proto__`, `constructor`, and
 * `prototype`), null attribute, array element, and unknown field as plain own
 * data without mutating prototypes or blowing the call stack.
 */
export function deepCloneJsonValue<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }

  const root: unknown = Array.isArray(value) ? [] : {};
  const stack: Array<{ source: unknown; target: unknown }> = [
    { source: value, target: root },
  ];

  while (stack.length > 0) {
    const frame = stack.pop();
    if (!frame) continue;

    if (Array.isArray(frame.source) && Array.isArray(frame.target)) {
      for (let i = 0; i < frame.source.length; i += 1) {
        const item: unknown = frame.source[i];
        if (item !== null && typeof item === 'object') {
          const cloned: unknown = Array.isArray(item) ? [] : {};
          frame.target[i] = cloned;
          stack.push({ source: item, target: cloned });
        } else {
          frame.target[i] = item;
        }
      }
      continue;
    }

    if (isPlainObject(frame.source) && isPlainObject(frame.target)) {
      const keys = Object.keys(frame.source);
      for (let i = 0; i < keys.length; i += 1) {
        const key = keys[i];
        if (key === undefined) continue;
        const prop = frame.source[key];
        if (prop !== null && typeof prop === 'object') {
          const cloned: unknown = Array.isArray(prop) ? [] : {};
          setSafeProperty(frame.target, key, cloned);
          stack.push({ source: prop, target: cloned });
        } else {
          setSafeProperty(frame.target, key, prop);
        }
      }
    }
  }

  return root as T;
}

/**
 * Iterative deep structural equality for JSON values (order-sensitive on arrays,
 * exact key presence and value comparison on objects).
 */
export function deepEqualJsonValue(a: unknown, b: unknown): boolean {
  const stack: Array<[unknown, unknown]> = [[a, b]];

  while (stack.length > 0) {
    const pair = stack.pop();
    if (!pair) continue;
    const [left, right] = pair;

    if (Object.is(left, right)) continue;
    if (
      left === null ||
      right === null ||
      typeof left !== 'object' ||
      typeof right !== 'object'
    ) {
      return false;
    }

    const leftIsArray = Array.isArray(left);
    const rightIsArray = Array.isArray(right);
    if (leftIsArray !== rightIsArray) return false;

    if (leftIsArray && rightIsArray) {
      if (left.length !== right.length) return false;
      for (let i = 0; i < left.length; i += 1) {
        stack.push([left[i], right[i]]);
      }
      continue;
    }

    if (isPlainObject(left) && isPlainObject(right)) {
      const leftKeys = Object.keys(left);
      const rightKeys = Object.keys(right);
      if (leftKeys.length !== rightKeys.length) return false;
      for (let i = 0; i < leftKeys.length; i += 1) {
        const key = leftKeys[i];
        if (
          key === undefined ||
          !Object.prototype.hasOwnProperty.call(right, key)
        ) {
          return false;
        }
        stack.push([left[key], right[key]]);
      }
      continue;
    }

    return false;
  }

  return true;
}

/**
 * Parses stored server document content into an immutable lossless model.
 * Plain text stays plain text; TipTap JSON preserves every block, mark,
 * attribute, and unknown field verbatim. Never parses or emits HTML.
 */
export function parseStoredDocument(
  raw: DocumentStoredContent | null | undefined
): StoredDocumentModel {
  if (raw === null || raw === undefined) {
    return {
      kind: 'plain-text',
      text: '',
      raw: '',
      editability: { editable: true, reasons: [] },
    };
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (isPlainObject(parsed) && parsed.type === 'doc') {
          const doc = deepCloneJsonValue(parsed as TipTapDocumentNode);
          return {
            kind: 'tiptap',
            encoding: 'json-string',
            raw,
            untouched: true,
            doc,
            editability: assessTipTapDocumentEditability(doc),
          };
        }
      } catch {
        // Non-JSON text stays plain text untouched.
      }
    }
    return {
      kind: 'plain-text',
      text: raw,
      raw,
      editability: { editable: true, reasons: [] },
    };
  }

  const doc = deepCloneJsonValue(raw);
  return {
    kind: 'tiptap',
    encoding: 'json-object',
    raw: null,
    untouched: true,
    doc,
    editability: assessTipTapDocumentEditability(doc),
  };
}

/**
 * Serializes a stored document model back to its stored representation with
 * zero data loss. Plain text always stays a plain string; untouched TipTap
 * JSON strings return verbatim; TipTap objects return a deep clone.
 */
export function serializeStoredDocument(
  model: StoredDocumentModel
): DocumentStoredContent {
  if (model.kind === 'plain-text') {
    return model.text;
  }
  if (model.encoding === 'json-string') {
    if (model.untouched && model.raw !== null) {
      return model.raw;
    }
    return JSON.stringify(model.doc);
  }
  return deepCloneJsonValue(model.doc);
}

/**
 * Produces the save payload for `content` only when the phone can edit the
 * document completely. Read-only documents are refused and never saved.
 */
export function serializeForSave(
  model: StoredDocumentModel
): SerializeForSaveResult {
  if (!model.editability.editable) {
    return {
      ok: false,
      reason: 'read-only',
      reasons: model.editability.reasons,
    };
  }
  return {
    ok: true,
    content: serializeStoredDocument(model),
  };
}

/**
 * Updates a plain-text document while keeping it plain text (never converting
 * it into a TipTap document by itself).
 */
export function updatePlainTextDocument(
  model: PlainTextStoredDocument,
  nextText: string
): PlainTextStoredDocument {
  if (model.text === nextText) return model;
  return { ...model, text: nextText };
}

/**
 * Replaces the TipTap AST only when the loaded document is completely editable.
 * A read-only document ignores updates and stays untouched.
 */
export function updateTipTapDocument(
  model: TipTapStoredDocument,
  nextDoc: TipTapDocumentNode
): TipTapStoredDocument {
  if (!model.editability.editable) return model;
  const cloned = deepCloneJsonValue(nextDoc);
  return {
    ...model,
    untouched: false,
    doc: cloned,
    editability: assessTipTapDocumentEditability(cloned),
  };
}

/**
 * Extracts plain text for accessible reading preview without ever producing
 * or interpreting HTML. Emits one line per leaf block (`paragraph`, `heading`,
 * `codeBlock`) in document order, preserving empty blocks.
 */
export function extractDocumentPlainText(model: StoredDocumentModel): string {
  if (model.kind === 'plain-text') {
    return model.text;
  }
  const chunks: string[] = [];
  const stack: TipTapNode[] = [model.doc];
  let hasEmittedBlock = false;

  while (stack.length > 0) {
    const item = stack.pop();
    if (item === undefined) continue;
    if (item.type === 'text' && typeof item.text === 'string') {
      chunks.push(item.text);
      continue;
    }
    if (item.type === 'hardBreak') {
      chunks.push('\n');
      continue;
    }
    if (item.type === 'mention' && isPlainObject(item.attrs)) {
      const displayName =
        typeof item.attrs.displayName === 'string'
          ? item.attrs.displayName
          : '';
      const prefix = item.attrs.entityType === 'task' ? '#' : '@';
      if (displayName.length > 0) chunks.push(`${prefix}${displayName}`);
      continue;
    }
    const isLeafBlock =
      item.type === 'paragraph' ||
      item.type === 'heading' ||
      item.type === 'codeBlock';
    if (isLeafBlock) {
      if (hasEmittedBlock) {
        chunks.push('\n');
      }
      hasEmittedBlock = true;
    }
    if (Array.isArray(item.content)) {
      for (let i = item.content.length - 1; i >= 0; i -= 1) {
        const child = item.content[i];
        if (child) stack.push(child);
      }
    }
  }

  return chunks.join('');
}
