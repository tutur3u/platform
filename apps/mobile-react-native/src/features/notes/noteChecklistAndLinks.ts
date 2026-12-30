import { deepCloneJsonValue } from '../documents/documentModel';
import { isPlainObject } from '../documents/documentEditability';
import {
  validateDocumentLinkInput,
  type ValidateDocumentLinkOptions,
} from '../documents/documentEditHelpers';
import type {
  DocumentLinkValidationResult,
  TipTapDocumentNode,
  TipTapNode,
} from '../documents/editTypes';
import {
  filterVisibleWorkspaceLinks,
  NOTE_LINK_KINDS,
  type NoteChecklistLine,
  type NoteLinkKind,
  type NoteLinkKindPermissions,
  type NoteLinkOption,
} from './partsTypes';
import type {
  NoteChecklistCursorSelection,
  NoteChecklistItem,
  NoteExternalLinkItem,
  NoteMentionAttrs,
  NoteMentionTarget,
  StoredNoteModel,
} from './editTypes';

const PLAIN_CHECKLIST_RE = /^(\s*(?:[-*+]\s+)?)\[([ xX])\](\s+)(.*)$/;
const NOTE_LINK_KIND_SET: ReadonlySet<string> = new Set<string>(
  NOTE_LINK_KINDS
);

function extractInlineText(nodes: readonly TipTapNode[] | undefined): string {
  if (!Array.isArray(nodes)) return '';
  const parts: string[] = [];
  for (const child of nodes) {
    if (!isPlainObject(child)) continue;
    if (child.type === 'text' && typeof child.text === 'string') {
      parts.push(child.text);
    } else if (child.type === 'mention' && isPlainObject(child.attrs)) {
      const displayName =
        typeof child.attrs.displayName === 'string'
          ? child.attrs.displayName
          : '';
      if (displayName.length > 0) parts.push(displayName);
    }
  }
  return parts.join('');
}

function measureInlineLength(nodes: readonly TipTapNode[] | undefined): number {
  if (!Array.isArray(nodes)) return 0;
  let len = 0;
  for (const child of nodes) {
    if (!isPlainObject(child)) continue;
    if (child.type === 'text' && typeof child.text === 'string') {
      len += child.text.length;
    } else {
      len += 1;
    }
  }
  return len;
}

/**
 * Extracts checklist items from a TipTap document in document order, tracking
 * flat character offsets matching Flutter `selectedChecklistItem`
 * (`note_checklist_selection.dart:15-50`).
 */
export function extractTipTapChecklistItems(
  doc: TipTapDocumentNode
): readonly NoteChecklistItem[] {
  const items: NoteChecklistItem[] = [];
  let offset = 0;

  function walk(node: TipTapNode, path: readonly number[]): void {
    const content = Array.isArray(node.content) ? node.content : [];

    if (node.type === 'taskItem') {
      const checked = isPlainObject(node.attrs) && node.attrs.checked === true;
      const firstParagraph = content.find(
        (child) => isPlainObject(child) && child.type === 'paragraph'
      );
      const start = offset;
      const text = firstParagraph
        ? extractInlineText(firstParagraph.content)
        : '';
      const length = firstParagraph
        ? measureInlineLength(firstParagraph.content)
        : 0;
      const index = items.length;

      items.push({
        key: `tiptap:${path.join('.')}`,
        index,
        path,
        start,
        length,
        text: text.trim(),
        checked,
      });

      offset += length + 1;

      for (let i = 0; i < content.length; i += 1) {
        const child = content[i];
        if (!child || child === firstParagraph) continue;
        walk(child, [...path, i]);
      }
      return;
    }

    if (
      node.type === 'paragraph' ||
      node.type === 'heading' ||
      node.type === 'codeBlock'
    ) {
      offset += measureInlineLength(content) + 1;
      return;
    }

    if (node.type === 'table' || node.type === 'horizontalRule') {
      offset += 2;
      return;
    }

    for (let i = 0; i < content.length; i += 1) {
      const child = content[i];
      if (child) walk(child, [...path, i]);
    }
  }

  walk(doc, []);
  return items;
}

/**
 * Extracts checklist items from plain-text markdown lines (`- [ ] ...` / `[x] ...`).
 */
export function extractPlainTextChecklistItems(
  text: string
): readonly NoteChecklistItem[] {
  if (text.length === 0) return [];
  const rawLines = text.split('\n');
  const items: NoteChecklistItem[] = [];
  let offset = 0;

  for (let lineIndex = 0; lineIndex < rawLines.length; lineIndex += 1) {
    const rawLine = rawLines[lineIndex] ?? '';
    const withoutCr = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const match = PLAIN_CHECKLIST_RE.exec(withoutCr);
    if (match) {
      const marker = match[2] ?? ' ';
      const itemText = (match[4] ?? '').trim();
      items.push({
        key: `plain:${lineIndex}`,
        index: lineIndex,
        path: [lineIndex],
        start: offset,
        length: withoutCr.length,
        text: itemText,
        checked: marker.toLowerCase() === 'x',
      });
    }
    offset += rawLine.length + 1;
  }

  return items;
}

/** Extracts checklist items from either a TipTap note or a plain-text note. */
export function extractNoteChecklistItems(
  model: StoredNoteModel
): readonly NoteChecklistItem[] {
  if (model.documentModel.kind === 'tiptap') {
    return extractTipTapChecklistItems(model.documentModel.doc);
  }
  return extractPlainTextChecklistItems(model.documentModel.text);
}

/**
 * Toggles ONLY the single `taskItem` at `targetIndex` in a TipTap document.
 * Every other checklist line, block, mark, attribute, and unknown field stays untouched.
 */
export function toggleTipTapChecklistItem(
  doc: TipTapDocumentNode,
  targetIndex: number
): TipTapDocumentNode {
  const items = extractTipTapChecklistItems(doc);
  const target = items.find((item) => item.index === targetIndex);
  if (!target) return doc;

  const cloned = deepCloneJsonValue(doc);
  let cursor: TipTapNode = cloned;
  for (const childIndex of target.path) {
    const children = cursor.content;
    if (!Array.isArray(children) || !children[childIndex]) {
      return doc;
    }
    cursor = children[childIndex] as TipTapNode;
  }

  if (cursor.type !== 'taskItem') return doc;
  const currentAttrs = isPlainObject(cursor.attrs) ? cursor.attrs : {};
  const currentChecked = currentAttrs.checked;
  if (currentChecked !== undefined && typeof currentChecked !== 'boolean') {
    return doc;
  }

  (cursor as { attrs?: Record<string, unknown> }).attrs = {
    ...currentAttrs,
    checked: !(currentChecked === true),
  };
  return cloned;
}

/**
 * Toggles ONLY the single plain-text checklist line at `targetLineIndex`,
 * leaving every other line and line ending verbatim.
 */
export function togglePlainTextChecklistLine(
  text: string,
  targetLineIndex: number
): string {
  if (targetLineIndex < 0) return text;
  const lines = text.split('\n');
  if (targetLineIndex >= lines.length) return text;

  const rawLine = lines[targetLineIndex] ?? '';
  const hasCr = rawLine.endsWith('\r');
  const line = hasCr ? rawLine.slice(0, -1) : rawLine;
  const match = PLAIN_CHECKLIST_RE.exec(line);
  if (!match) return text;

  const prefix = match[1] ?? '';
  const marker = match[2] ?? ' ';
  const space = match[3] ?? ' ';
  const rest = match[4] ?? '';
  const nextMarker = marker.toLowerCase() === 'x' ? ' ' : 'x';

  lines[targetLineIndex] =
    `${prefix}[${nextMarker}]${space}${rest}${hasCr ? '\r' : ''}`;
  return lines.join('\n');
}

/**
 * Selects the exact checklist item at `cursorOffset`, matching Flutter
 * `selectedChecklistItem` (`note_checklist_selection.dart:15-50`).
 * Returns `null` for ordinary text, negative offsets, or empty checklist lines.
 */
export function selectChecklistItemAtCursor(
  model: StoredNoteModel,
  cursorOffset: number
): NoteChecklistCursorSelection | null {
  if (!Number.isFinite(cursorOffset) || cursorOffset < 0) return null;
  const items = extractNoteChecklistItems(model);

  for (const item of items) {
    if (
      cursorOffset >= item.start &&
      cursorOffset <= item.start + item.length
    ) {
      if (item.text.trim().length === 0) return null;
      return {
        index: item.index,
        path: item.path,
        start: item.start,
        length: item.length,
        text: item.text,
        checked: item.checked,
      };
    }
  }
  return null;
}

/** Adapts one cursor-selected checklist line for `NoteTaskConversionSheet`. */
export function toNoteChecklistLine(
  selection: NoteChecklistCursorSelection
): NoteChecklistLine {
  return {
    key: `cursor:${selection.index}:${selection.start}`,
    lineIndex: selection.index,
    text: selection.text,
    checked: selection.checked,
    rawLine: selection.text,
  };
}

/**
 * Replaces ONLY the cursor-selected checklist item's paragraph content with a
 * task mention node, matching Flutter `notes_page_tasks.dart:17-31`.
 * Refuses to modify the document if the line at `selection.path` changed,
 * moved, or was already replaced with a task mention.
 */
export function replaceTipTapChecklistItemWithTaskMention(
  doc: TipTapDocumentNode,
  selection: NoteChecklistCursorSelection,
  taskId: string,
  workspaceId: string
): TipTapDocumentNode {
  const cloned = deepCloneJsonValue(doc);
  let cursor: TipTapNode = cloned;
  for (const childIndex of selection.path) {
    const children = cursor.content;
    if (!Array.isArray(children) || !children[childIndex]) {
      return doc;
    }
    cursor = children[childIndex] as TipTapNode;
  }
  if (cursor.type !== 'taskItem' || !Array.isArray(cursor.content)) {
    return doc;
  }

  const paragraph = cursor.content.find(
    (child) => isPlainObject(child) && child.type === 'paragraph'
  );
  if (!paragraph) return doc;

  const currentInline: readonly TipTapNode[] = Array.isArray(paragraph.content)
    ? paragraph.content
    : [];
  const alreadyTaskMention = currentInline.some(
    (node) =>
      isPlainObject(node) &&
      node.type === 'mention' &&
      isPlainObject(node.attrs) &&
      node.attrs.entityType === 'task'
  );
  if (alreadyTaskMention) return doc;

  const currentText = extractInlineText(currentInline).trim();
  const currentLength = measureInlineLength(currentInline);
  if (currentText !== selection.text || currentLength !== selection.length) {
    return doc;
  }

  (paragraph as { content?: TipTapNode[] }).content = [
    {
      type: 'mention',
      attrs: {
        entityId: taskId,
        entityType: 'task',
        displayName: selection.text,
        workspaceId,
      },
    },
  ];
  return cloned;
}

/**
 * Shared link validation for notes and documents (http/https with host, mailto,
 * plain tel, and own-workspace storage share links). Delegates directly to
 * `validateDocumentLinkInput` from `document-edit`.
 */
export function validateNoteLinkUrl(
  raw: string,
  options?: ValidateDocumentLinkOptions
): DocumentLinkValidationResult {
  return validateDocumentLinkInput(raw, options);
}

/** Builds mention attrs matching Flutter `notes_page_links.dart:133-140`. */
export function buildNoteMentionAttrs(
  option: NoteLinkOption,
  workspaceId: string
): NoteMentionAttrs {
  return {
    entityId: option.id,
    entityType: option.kind,
    displayName: option.title,
    workspaceId,
  };
}

/**
 * Filters workspace link candidates so only host-provided items matching the
 * active workspace, visibility, permissions, and HTTPS checks are shown.
 */
export function resolveHostWorkspaceLinks(
  options: readonly NoteLinkOption[],
  params: {
    readonly kind: NoteLinkKind;
    readonly query: string;
    readonly workspaceId?: string | null;
    readonly permissions?: NoteLinkKindPermissions;
  }
): readonly NoteLinkOption[] {
  return filterVisibleWorkspaceLinks(options, params);
}

const NON_TEXT_INLINE_LEAF_NODES = new Set([
  'mention',
  'hardBreak',
  'image',
  'imageResize',
  'video',
]);

/**
 * Extracts validated links (http/https, mailto, plain tel, and own-workspace
 * file links) from a TipTap note using the shared link validator.
 * Uses the same offset coordinates as `extractTipTapChecklistItems`
 * (counting non-text inline nodes such as `mention` and `hardBreak` as length 1).
 */
export function extractNoteExternalLinks(
  doc: TipTapDocumentNode,
  options?: { readonly workspaceId?: string | null }
): readonly NoteExternalLinkItem[] {
  const links: NoteExternalLinkItem[] = [];
  let offset = 0;

  function walk(node: TipTapNode): void {
    if (node.type === 'text' && typeof node.text === 'string') {
      const text = node.text;
      if (Array.isArray(node.marks)) {
        for (const mark of node.marks) {
          if (
            isPlainObject(mark) &&
            mark.type === 'link' &&
            isPlainObject(mark.attrs) &&
            typeof mark.attrs.href === 'string'
          ) {
            const validated = validateNoteLinkUrl(mark.attrs.href, {
              workspaceId: options?.workspaceId,
              allowEmpty: false,
              autoPrefixHttps: false,
            });
            if (validated.kind === 'valid') {
              links.push({
                key: `${offset}:${validated.href}`,
                text: text.trim().length > 0 ? text : validated.displayTarget,
                href: validated.href,
                host: validated.host,
                displayTarget: validated.displayTarget,
                scheme: validated.scheme,
                start: offset,
                length: text.length,
              });
            }
          }
        }
      }
      offset += text.length;
      return;
    }

    if (NON_TEXT_INLINE_LEAF_NODES.has(node.type)) {
      offset += 1;
      return;
    }

    if (node.type === 'table' || node.type === 'horizontalRule') {
      offset += 2;
      return;
    }

    const content = Array.isArray(node.content) ? node.content : [];
    for (const child of content) {
      if (child) walk(child);
    }
    if (
      node.type === 'paragraph' ||
      node.type === 'heading' ||
      node.type === 'codeBlock'
    ) {
      offset += 1;
    }
  }

  walk(doc);
  return links;
}

/**
 * Extracts workspace mentions from a TipTap note, showing ONLY items whose
 * workspace matches `workspaceId` and (when `authorizedLinks` is supplied by
 * the host) whose `(kind, id)` exists in `authorizedLinks`.
 */
export function extractNoteMentions(
  doc: TipTapDocumentNode,
  options?: {
    readonly workspaceId?: string | null;
    readonly authorizedLinks?: readonly NoteLinkOption[];
  }
): readonly NoteMentionTarget[] {
  const workspaceId = options?.workspaceId ?? null;
  const authorizedMap = options?.authorizedLinks
    ? new Map(
        options.authorizedLinks
          .filter(
            (item) =>
              item.canView !== false &&
              (!workspaceId ||
                item.workspaceId === undefined ||
                item.workspaceId === workspaceId)
          )
          .map((item) => [`${item.kind}:${item.id}`, item] as const)
      )
    : null;

  const mentions: NoteMentionTarget[] = [];
  const seen = new Set<string>();

  function walk(node: TipTapNode): void {
    if (node.type === 'mention' && isPlainObject(node.attrs)) {
      const id =
        typeof node.attrs.entityId === 'string' ? node.attrs.entityId : '';
      const rawKind =
        typeof node.attrs.entityType === 'string' ? node.attrs.entityType : '';
      const mentionWsId =
        typeof node.attrs.workspaceId === 'string'
          ? node.attrs.workspaceId
          : '';
      const rawTitle =
        typeof node.attrs.displayName === 'string'
          ? node.attrs.displayName
          : '';

      if (id.length > 0 && NOTE_LINK_KIND_SET.has(rawKind)) {
        const kind = rawKind as NoteLinkKind;
        const wsMatches = !workspaceId || mentionWsId === workspaceId;
        const key = `${kind}:${id}` as const;
        const hostEntry = authorizedMap ? authorizedMap.get(key) : undefined;
        const isAllowed = authorizedMap ? hostEntry !== undefined : wsMatches;

        if (wsMatches && isAllowed && !seen.has(key)) {
          const displayName = (hostEntry?.title ?? rawTitle).trim();
          if (displayName.length > 0) {
            seen.add(key);
            mentions.push({
              id,
              kind,
              workspaceId: mentionWsId || workspaceId || '',
              displayName,
            });
          }
        }
      }
      return;
    }

    const content = Array.isArray(node.content) ? node.content : [];
    for (const child of content) {
      if (child) walk(child);
    }
  }

  walk(doc);
  return mentions;
}

/**
 * Updates a single external or own-workspace link's text and `href` in a TipTap
 * document. Refuses disallowed URLs and leaves every other node/mark untouched.
 * Uses the same offset coordinates as `extractNoteExternalLinks` and
 * `extractTipTapChecklistItems`.
 */
export function updateTipTapExternalLink(
  doc: TipTapDocumentNode,
  target: {
    readonly start: number;
    readonly length: number;
    readonly oldHref: string;
  },
  next: { readonly text: string; readonly href: string },
  options?: { readonly workspaceId?: string | null }
): TipTapDocumentNode {
  const validated = validateNoteLinkUrl(next.href, {
    workspaceId: options?.workspaceId,
    allowEmpty: false,
    autoPrefixHttps: true,
  });
  if (validated.kind !== 'valid') return doc;
  const { href } = validated;

  const cloned = deepCloneJsonValue(doc);
  let offset = 0;
  let updated = false;

  function walk(node: TipTapNode): void {
    if (updated) return;
    if (node.type === 'text' && typeof node.text === 'string') {
      const textLen = node.text.length;
      if (
        offset === target.start &&
        textLen === target.length &&
        Array.isArray(node.marks)
      ) {
        for (const mark of node.marks) {
          if (
            isPlainObject(mark) &&
            mark.type === 'link' &&
            isPlainObject(mark.attrs) &&
            mark.attrs.href === target.oldHref
          ) {
            const nextLabel =
              next.text.trim().length > 0 ? next.text.trim() : href;
            (node as { text?: string }).text = nextLabel;
            (mark.attrs as Record<string, unknown>).href = href;
            updated = true;
            return;
          }
        }
      }
      offset += textLen;
      return;
    }

    if (NON_TEXT_INLINE_LEAF_NODES.has(node.type)) {
      offset += 1;
      return;
    }

    if (node.type === 'table' || node.type === 'horizontalRule') {
      offset += 2;
      return;
    }

    const content = Array.isArray(node.content) ? node.content : [];
    for (const child of content) {
      if (child) walk(child);
      if (updated) return;
    }
    if (
      node.type === 'paragraph' ||
      node.type === 'heading' ||
      node.type === 'codeBlock'
    ) {
      offset += 1;
    }
  }

  walk(cloned);
  return updated ? cloned : doc;
}
