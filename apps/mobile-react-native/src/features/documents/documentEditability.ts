import { parseHttpUrl } from '../../logic/shared/url';
import type {
  DocumentEditabilityReport,
  DocumentReadOnlyReason,
  TipTapDocumentNode,
} from './editTypes';

const SWATCH_HUE_SET = new Set([
  'yellow',
  'orange',
  'red',
  'pink',
  'purple',
  'blue',
  'green',
  'gray',
]);

const STANDARD_DOC_KEYS = new Set(['type', 'content']);
const STANDARD_NODE_KEYS = new Set([
  'type',
  'attrs',
  'content',
  'marks',
  'text',
]);
const STANDARD_MARK_KEYS = new Set(['type', 'attrs']);

const SIMPLE_MARKS = new Set([
  'bold',
  'italic',
  'underline',
  'strike',
  'code',
  'subscript',
  'superscript',
]);

const ALLOWED_ALIGNMENTS = new Set(['left', 'center', 'right']);
const ALLOWED_MENTION_TYPES = new Set([
  'user',
  'workspace',
  'project',
  'task',
  'date',
]);

const NODE_ALLOWED_ATTRS: Readonly<Record<string, ReadonlySet<string>>> = {
  paragraph: new Set(['textAlign']),
  heading: new Set(['level', 'textAlign']),
  blockquote: new Set(),
  codeBlock: new Set(['language']),
  horizontalRule: new Set(),
  bulletList: new Set(),
  orderedList: new Set(['start', 'type']),
  listItem: new Set(),
  taskList: new Set(),
  taskItem: new Set(['checked']),
  hardBreak: new Set(),
  mention: new Set([
    'userId',
    'entityId',
    'entityType',
    'displayName',
    'avatarUrl',
    'subtitle',
    'priority',
    'listColor',
    'assignees',
    'workspaceId',
  ]),
  image: new Set([
    'src',
    'alt',
    'title',
    'width',
    'height',
    'containerStyle',
    'wrapperStyle',
  ]),
  imageResize: new Set([
    'src',
    'alt',
    'title',
    'width',
    'height',
    'containerStyle',
    'wrapperStyle',
  ]),
  video: new Set(['src']),
  table: new Set(),
  tableRow: new Set(),
  tableCell: new Set(['colspan', 'rowspan', 'colwidth']),
  tableHeader: new Set(['colspan', 'rowspan', 'colwidth']),
};

const LIST_ITEM_ALLOWED_CHILDREN = new Set([
  'paragraph',
  'bulletList',
  'orderedList',
  'taskList',
]);

export function isPlainObject(
  value: unknown
): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isThemeTextColorVar(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const match = /^var\(\s*--([a-z]+)\s*\)$/i.exec(value.trim());
  return match !== null && SWATCH_HUE_SET.has((match[1] ?? '').toLowerCase());
}

function isThemeHighlightColorVar(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const match = /^var\(\s*--calendar-bg-([a-z]+)\s*\)$/i.exec(value.trim());
  return match !== null && SWATCH_HUE_SET.has((match[1] ?? '').toLowerCase());
}

function checkUnknownKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  path: string,
  reasons: DocumentReadOnlyReason[]
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      reasons.push({ code: 'unknown-field', path, detail: key });
    }
  }
}

function inspectMark(
  mark: unknown,
  path: string,
  reasons: DocumentReadOnlyReason[]
): void {
  if (!isPlainObject(mark) || typeof mark.type !== 'string') {
    reasons.push({ code: 'malformed-node', path, detail: 'mark' });
    return;
  }

  checkUnknownKeys(mark, STANDARD_MARK_KEYS, path, reasons);

  const attrs = mark.attrs;
  if (attrs !== undefined && !isPlainObject(attrs)) {
    reasons.push({ code: 'malformed-node', path, detail: 'mark.attrs' });
    return;
  }

  if (SIMPLE_MARKS.has(mark.type)) {
    if (attrs && Object.keys(attrs).length > 0) {
      reasons.push({
        code: 'unsupported-attribute',
        path,
        detail: `${mark.type}.attrs`,
      });
    }
    return;
  }

  if (mark.type === 'link') {
    if (!attrs) {
      reasons.push({ code: 'malformed-node', path, detail: 'link.attrs' });
      return;
    }
    checkUnknownKeys(
      attrs,
      new Set(['href', 'target', 'rel', 'class']),
      `${path}.attrs`,
      reasons
    );
    if (typeof attrs.href !== 'string' || parseHttpUrl(attrs.href) === null) {
      reasons.push({
        code: 'unsupported-attribute',
        path,
        detail: 'link.href',
      });
    }
    if (attrs.class !== undefined && attrs.class !== null) {
      reasons.push({
        code: 'unsupported-attribute',
        path,
        detail: 'link.class',
      });
    }
    return;
  }

  if (mark.type === 'highlight') {
    if (!attrs) return;
    checkUnknownKeys(
      attrs,
      new Set(['color', 'textColor']),
      `${path}.attrs`,
      reasons
    );
    if (
      attrs.color !== undefined &&
      attrs.color !== null &&
      !isThemeHighlightColorVar(attrs.color)
    ) {
      reasons.push({
        code: 'unsupported-attribute',
        path,
        detail: 'highlight.color',
      });
    }
    if (
      attrs.textColor !== undefined &&
      attrs.textColor !== null &&
      !isThemeTextColorVar(attrs.textColor)
    ) {
      reasons.push({
        code: 'unsupported-attribute',
        path,
        detail: 'highlight.textColor',
      });
    }
    return;
  }

  if (mark.type === 'textStyle') {
    if (!attrs) return;
    checkUnknownKeys(
      attrs,
      new Set(['color', 'backgroundColor']),
      `${path}.attrs`,
      reasons
    );
    if (attrs.backgroundColor !== undefined && attrs.backgroundColor !== null) {
      reasons.push({
        code: 'unsupported-attribute',
        path,
        detail: 'textStyle.backgroundColor',
      });
    }
    if (
      attrs.color !== undefined &&
      attrs.color !== null &&
      !isThemeTextColorVar(attrs.color)
    ) {
      reasons.push({
        code: 'unsupported-attribute',
        path,
        detail: 'textStyle.color',
      });
    }
    return;
  }

  reasons.push({ code: 'unsupported-mark', path, detail: mark.type });
}

function isPlainTableCellContent(content: readonly unknown[]): boolean {
  for (let i = 0; i < content.length; i += 1) {
    const block = content[i];
    if (!isPlainObject(block) || block.type !== 'paragraph') return false;
    if (block.content === undefined) continue;
    if (!Array.isArray(block.content)) return false;
    for (let j = 0; j < block.content.length; j += 1) {
      const inline = block.content[j];
      if (!isPlainObject(inline) || inline.type !== 'text') return false;
      if (typeof inline.text !== 'string') return false;
      if (Array.isArray(inline.marks) && inline.marks.length > 0) return false;
    }
  }
  return true;
}

function inspectNodeAttributes(
  node: Record<string, unknown>,
  nodeType: string,
  path: string,
  reasons: DocumentReadOnlyReason[]
): void {
  const attrs = node.attrs;
  if (attrs === undefined) return;
  if (!isPlainObject(attrs)) {
    reasons.push({ code: 'malformed-node', path, detail: 'attrs' });
    return;
  }

  const allowedAttrs = NODE_ALLOWED_ATTRS[nodeType];
  if (allowedAttrs) {
    checkUnknownKeys(attrs, allowedAttrs, `${path}.attrs`, reasons);
  }

  if (nodeType === 'paragraph' || nodeType === 'heading') {
    const align = attrs.textAlign;
    if (
      align !== undefined &&
      align !== null &&
      (typeof align !== 'string' || !ALLOWED_ALIGNMENTS.has(align))
    ) {
      reasons.push({
        code: 'unsupported-attribute',
        path,
        detail: `${nodeType}.textAlign`,
      });
    }
  }

  if (nodeType === 'heading') {
    if (attrs.level !== 1 && attrs.level !== 2 && attrs.level !== 3) {
      reasons.push({
        code: 'unsupported-attribute',
        path,
        detail: `heading.level=${String(attrs.level)}`,
      });
    }
  } else if (nodeType === 'codeBlock') {
    if (
      attrs.language !== undefined &&
      attrs.language !== null &&
      attrs.language !== ''
    ) {
      reasons.push({
        code: 'unsupported-attribute',
        path,
        detail: 'codeBlock.language',
      });
    }
  } else if (nodeType === 'orderedList') {
    if (
      attrs.start !== undefined &&
      attrs.start !== null &&
      attrs.start !== 1
    ) {
      reasons.push({
        code: 'unsupported-attribute',
        path,
        detail: 'orderedList.start',
      });
    }
    if (attrs.type !== undefined && attrs.type !== null) {
      reasons.push({
        code: 'unsupported-attribute',
        path,
        detail: 'orderedList.type',
      });
    }
  } else if (nodeType === 'taskItem') {
    if (attrs.checked !== undefined && typeof attrs.checked !== 'boolean') {
      reasons.push({
        code: 'unsupported-attribute',
        path,
        detail: `taskItem.checked=${String(attrs.checked)}`,
      });
    }
  } else if (nodeType === 'mention') {
    const entityType = attrs.entityType;
    if (
      entityType !== undefined &&
      entityType !== null &&
      (typeof entityType !== 'string' || !ALLOWED_MENTION_TYPES.has(entityType))
    ) {
      reasons.push({
        code: 'unsupported-attribute',
        path,
        detail: `mention.entityType=${String(entityType)}`,
      });
    }
  } else if (nodeType === 'image' || nodeType === 'imageResize') {
    if (typeof attrs.src !== 'string' || attrs.src.trim().length === 0) {
      reasons.push({ code: 'malformed-node', path, detail: `${nodeType}.src` });
    }
    for (const styleKey of [
      'containerStyle',
      'wrapperStyle',
      'title',
    ] as const) {
      if (attrs[styleKey] !== undefined && attrs[styleKey] !== null) {
        reasons.push({
          code: 'unsupported-attribute',
          path,
          detail: `${nodeType}.${styleKey}`,
        });
      }
    }
  } else if (nodeType === 'video') {
    if (typeof attrs.src !== 'string' || attrs.src.trim().length === 0) {
      reasons.push({ code: 'malformed-node', path, detail: 'video.src' });
    }
  } else if (nodeType === 'tableCell' || nodeType === 'tableHeader') {
    if (typeof attrs.colspan === 'number' && attrs.colspan > 1) {
      reasons.push({
        code: 'unsupported-attribute',
        path,
        detail: `${nodeType}.colspan`,
      });
    }
    if (typeof attrs.rowspan === 'number' && attrs.rowspan > 1) {
      reasons.push({
        code: 'unsupported-attribute',
        path,
        detail: `${nodeType}.rowspan`,
      });
    }
    if (attrs.colwidth !== undefined && attrs.colwidth !== null) {
      reasons.push({
        code: 'unsupported-attribute',
        path,
        detail: `${nodeType}.colwidth`,
      });
    }
  }
}

/**
 * Checks whether the phone can edit a TipTap document completely without losing
 * any block, mark, attribute, or unknown field. Any unsupported feature makes
 * the document read-only.
 */
export function assessTipTapDocumentEditability(
  doc: TipTapDocumentNode
): DocumentEditabilityReport {
  const reasons: DocumentReadOnlyReason[] = [];

  if (!isPlainObject(doc) || doc.type !== 'doc') {
    reasons.push({ code: 'malformed-node', path: 'doc', detail: 'root' });
    return { editable: false, reasons };
  }

  checkUnknownKeys(doc, STANDARD_DOC_KEYS, 'doc', reasons);

  if (doc.content === undefined) {
    return { editable: reasons.length === 0, reasons };
  }
  if (!Array.isArray(doc.content)) {
    reasons.push({ code: 'malformed-node', path: 'doc', detail: 'content' });
    return { editable: false, reasons };
  }

  const stack: Array<{ node: unknown; path: string; parentType: string }> = [];
  for (let i = doc.content.length - 1; i >= 0; i -= 1) {
    stack.push({
      node: doc.content[i],
      path: `doc.content[${i}]`,
      parentType: 'doc',
    });
  }

  while (stack.length > 0) {
    const frame = stack.pop();
    if (!frame) continue;
    const { node, path, parentType } = frame;

    if (!isPlainObject(node) || typeof node.type !== 'string') {
      reasons.push({ code: 'malformed-node', path, detail: 'node' });
      continue;
    }

    const nodeType = node.type;
    checkUnknownKeys(node, STANDARD_NODE_KEYS, path, reasons);

    if (nodeType === 'text') {
      if (typeof node.text !== 'string') {
        reasons.push({ code: 'malformed-node', path, detail: 'text' });
      }
      if (node.attrs !== undefined) {
        reasons.push({ code: 'unknown-field', path, detail: 'attrs' });
      }
      if (node.content !== undefined) {
        reasons.push({ code: 'unknown-field', path, detail: 'content' });
      }
      if (node.marks !== undefined) {
        if (!Array.isArray(node.marks)) {
          reasons.push({ code: 'malformed-node', path, detail: 'marks' });
        } else if (parentType === 'codeBlock' && node.marks.length > 0) {
          reasons.push({
            code: 'unsupported-mark',
            path,
            detail: 'codeBlock.marks',
          });
        } else {
          for (let m = 0; m < node.marks.length; m += 1) {
            inspectMark(node.marks[m], `${path}.marks[${m}]`, reasons);
          }
        }
      }
      continue;
    }

    if (!Object.prototype.hasOwnProperty.call(NODE_ALLOWED_ATTRS, nodeType)) {
      reasons.push({ code: 'unsupported-node', path, detail: nodeType });
      continue;
    }

    if (parentType === 'blockquote' && nodeType !== 'paragraph') {
      reasons.push({
        code: 'unsupported-node',
        path,
        detail: `blockquote>${nodeType}`,
      });
      continue;
    }

    if (
      (parentType === 'listItem' || parentType === 'taskItem') &&
      !LIST_ITEM_ALLOWED_CHILDREN.has(nodeType)
    ) {
      reasons.push({
        code: 'unsupported-node',
        path,
        detail: `${parentType}>${nodeType}`,
      });
      continue;
    }

    if (node.marks !== undefined) {
      if (!Array.isArray(node.marks)) {
        reasons.push({ code: 'malformed-node', path, detail: 'marks' });
      } else {
        for (let m = 0; m < node.marks.length; m += 1) {
          inspectMark(node.marks[m], `${path}.marks[${m}]`, reasons);
        }
      }
    }

    inspectNodeAttributes(node, nodeType, path, reasons);

    if (node.content === undefined) continue;
    if (!Array.isArray(node.content)) {
      reasons.push({ code: 'malformed-node', path, detail: 'content' });
      continue;
    }

    if (
      (nodeType === 'tableCell' || nodeType === 'tableHeader') &&
      !isPlainTableCellContent(node.content)
    ) {
      reasons.push({
        code: 'unsupported-node',
        path,
        detail: `${nodeType}.richContent`,
      });
      continue;
    }

    for (let i = node.content.length - 1; i >= 0; i -= 1) {
      stack.push({
        node: node.content[i],
        path: `${path}.content[${i}]`,
        parentType: nodeType,
      });
    }
  }

  return { editable: reasons.length === 0, reasons };
}
