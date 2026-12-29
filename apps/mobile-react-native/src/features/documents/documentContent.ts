import type { BadgeTone } from '../../ui';
import type { getMessages } from '../../l10n';
import type { DocumentSyncState } from './types';

export interface TipTapNode {
  readonly type: string;
  readonly attrs?: Readonly<Record<string, unknown>>;
  readonly text?: string;
  readonly marks?: readonly Readonly<Record<string, unknown>>[];
  readonly content?: readonly TipTapNode[];
  readonly [key: string]: unknown;
}

export interface EditableTextBlock {
  readonly kind: 'text';
  readonly index: number;
  readonly originalNode: TipTapNode;
  readonly originalText: string;
}

export interface PreservedRichBlock {
  readonly kind: 'preserved';
  readonly index: number;
  readonly originalNode: TipTapNode;
  readonly nodeType: string;
}

export type DocumentContentBlock = EditableTextBlock | PreservedRichBlock;

export interface ParsedDocumentContent {
  readonly isTipTap: boolean;
  readonly raw: string;
  readonly rootDoc: TipTapNode | null;
  readonly blocks: readonly DocumentContentBlock[];
  readonly plainText: string;
}

const EDITABLE_BLOCK_TYPES = new Set(['paragraph', 'heading', 'codeBlock']);

function isTipTapNode(value: unknown): value is TipTapNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as { type?: unknown }).type === 'string'
  );
}

/**
 * Extracts plain text only when a block's children consist strictly of
 * unmarked `text` and `hardBreak` nodes. Blocks containing mentions, images,
 * tables, links, or styled marks return `null` so they pass through byte-for-byte.
 */
function extractPurePlainText(node: TipTapNode): string | null {
  if (!EDITABLE_BLOCK_TYPES.has(node.type)) return null;
  if (node.content === undefined) return '';
  if (!Array.isArray(node.content)) return null;

  let text = '';
  for (const child of node.content) {
    if (!isTipTapNode(child)) return null;
    if (child.type === 'hardBreak') {
      text += '\n';
      continue;
    }
    if (child.type !== 'text') return null;
    if (Array.isArray(child.marks) && child.marks.length > 0) return null;
    if (typeof child.text !== 'string') return null;
    text += child.text;
  }
  return text;
}

function buildTextContent(text: string): TipTapNode[] | undefined {
  if (text.length === 0) return undefined;
  const lines = text.split('\n');
  const nodes: TipTapNode[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const segment = lines[i] ?? '';
    if (segment.length > 0) {
      nodes.push({ type: 'text', text: segment });
    }
    if (i < lines.length - 1) {
      nodes.push({ type: 'hardBreak' });
    }
  }
  return nodes.length > 0 ? nodes : undefined;
}

/**
 * Parses stored document content (TipTap JSON or plain text) into a snapshot
 * that preserves every untouched and non-text block byte-for-byte on save.
 */
export function parseDocumentContent(raw: string): ParsedDocumentContent {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isTipTapNode(parsed) && parsed.type === 'doc') {
        const rawChildren = Array.isArray(parsed.content) ? parsed.content : [];
        const blocks: DocumentContentBlock[] = [];
        for (let i = 0; i < rawChildren.length; i += 1) {
          const node = rawChildren[i];
          if (!isTipTapNode(node)) continue;
          const plain = extractPurePlainText(node);
          if (plain !== null) {
            blocks.push({
              kind: 'text',
              index: i,
              originalNode: node,
              originalText: plain,
            });
          } else {
            blocks.push({
              kind: 'preserved',
              index: i,
              originalNode: node,
              nodeType: node.type,
            });
          }
        }
        return {
          isTipTap: true,
          raw,
          rootDoc: parsed,
          blocks,
          plainText: blocks
            .filter((b): b is EditableTextBlock => b.kind === 'text')
            .map((b) => b.originalText)
            .join('\n'),
        };
      }
    } catch {
      // Non-JSON content is handled as plain text below.
    }
  }

  return {
    isTipTap: false,
    raw,
    rootDoc: null,
    blocks: [],
    plainText: raw,
  };
}

/**
 * Rebuilds TipTap JSON from edited text block overrides while preserving all
 * untouched text blocks and all rich/non-text blocks (images, tables, mentions,
 * code languages, etc.) byte-for-byte.
 */
export function serializeDocumentContent(
  snapshot: ParsedDocumentContent,
  blockEdits: Readonly<Record<number, string>>,
  plainTextValue: string
): string {
  if (!snapshot.isTipTap || !snapshot.rootDoc) {
    return plainTextValue;
  }

  let anyChanged = false;
  for (const block of snapshot.blocks) {
    if (block.kind !== 'text') continue;
    const edited = blockEdits[block.index];
    if (edited !== undefined && edited !== block.originalText) {
      anyChanged = true;
      break;
    }
  }
  if (!anyChanged) {
    return snapshot.raw;
  }

  const nextContent = snapshot.blocks.map((block): TipTapNode => {
    if (block.kind === 'preserved') {
      return block.originalNode;
    }
    const edited = blockEdits[block.index];
    if (edited === undefined || edited === block.originalText) {
      return block.originalNode;
    }
    const nextChildren = buildTextContent(edited);
    const updated: Record<string, unknown> = { ...block.originalNode };
    if (nextChildren) {
      updated.content = nextChildren;
    } else {
      delete updated.content;
    }
    return updated as TipTapNode;
  });

  return JSON.stringify({
    ...snapshot.rootDoc,
    content: nextContent,
  });
}

export function extractReaderPreview(snapshot: ParsedDocumentContent): string {
  if (!snapshot.isTipTap) return snapshot.plainText;
  const parts: string[] = [];
  const collectText = (node: TipTapNode): string => {
    if (typeof node.text === 'string') return node.text;
    if (node.type === 'hardBreak') return '\n';
    if (Array.isArray(node.content)) {
      return node.content.map(collectText).join('');
    }
    return '';
  };
  for (const block of snapshot.blocks) {
    const text =
      block.kind === 'text'
        ? block.originalText
        : collectText(block.originalNode);
    if (text.trim().length > 0) parts.push(text);
  }
  return parts.join('\n\n');
}

export function syncBadgeFor(
  state: DocumentSyncState | undefined,
  m: ReturnType<typeof getMessages>
): { label: string; tone: BadgeTone } | null {
  switch (state) {
    case 'queued':
      return { label: m.offlineEditQueued, tone: 'orange' };
    case 'syncing':
      return { label: m.offlineEditSyncing, tone: 'blue' };
    case 'failed':
      return { label: m.offlineEditFailed, tone: 'destructive' };
    case 'conflict':
      return { label: m.offlineEditConflict, tone: 'destructive' };
    default:
      return null;
  }
}
