import {
  isRecord,
  type Json,
  requireDate,
  requireList,
  requireString,
} from './models';

/** Words in one style. A link opens only with a scheme listed in `webLink`. */
export type MessageSpan = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  href?: string;
};
export type MessageFileKind = 'image' | 'video';
export type MessageBlock =
  | { type: 'text'; heading: boolean; spans: MessageSpan[] }
  | { type: 'list'; start: number | null; items: MessageBlock[][] }
  | {
      type: 'file';
      kind: MessageFileKind;
      /** Null when the center's storage cannot give the file now. */
      url: string | null;
      /** Width over height, so the text below never moves. */
      ratio: number;
    }
  | { type: 'youtube'; videoId: string };

/** One message of the center, in the order the staff wrote it. */
export type Message = {
  id: string;
  createdAt: Date;
  title: string;
  blocks: MessageBlock[];
};

const MAX_DEPTH = 8;
const youTubeId = /^[\w-]{11}$/;
const webLink = /^(?:https?:\/\/|mailto:|tel:)\S+$/i;
// Plain HTTP only reaches a server on the developer's own computer.
const fileLink =
  /^(?:https:\/\/|http:\/\/(?:localhost|127\.0\.0\.1|10\.0\.2\.2)[:/])\S+$/i;

export const isFileLink = (value: unknown): value is string =>
  typeof value === 'string' && fileLink.test(value);

/** The links of the files a formatted text names. */
export function fileLinks(json: Json): ReadonlyMap<string, string> {
  const links = new Map<string, string>();
  for (const { id, url } of requireList(json, 'media')) {
    if (typeof id === 'string' && isFileLink(url)) links.set(id, url);
  }
  return links;
}

const nodesOf = (value: unknown): Json[] =>
  Array.isArray(value) ? value.filter(isRecord) : [];
const attrsOf = (node: Json): Json => (isRecord(node.attrs) ? node.attrs : {});

function spansOf(node: Json): MessageSpan[] {
  return nodesOf(node.content).flatMap((part): MessageSpan[] => {
    if (part.type === 'hardBreak') return [{ text: '\n' }];
    if (part.type !== 'text' || typeof part.text !== 'string') return [];
    const span: MessageSpan = { text: part.text };
    for (const mark of nodesOf(part.marks)) {
      const { href } = attrsOf(mark);
      if (mark.type === 'bold') span.bold = true;
      if (mark.type === 'italic') span.italic = true;
      if (mark.type === 'underline') span.underline = true;
      if (
        mark.type === 'link' &&
        typeof href === 'string' &&
        webLink.test(href)
      ) {
        span.href = href;
      }
    }
    return [span];
  });
}

function ratioOf({ width, height }: Json): number {
  const ratio = Number(width) / Number(height);
  // A very long or very wide picture still leaves room for the words.
  return ratio > 0 && Number.isFinite(ratio)
    ? Math.min(Math.max(ratio, 0.4), 4)
    : 16 / 9;
}

/** Parts this version does not know are left out; the rest stays readable. */
export function blocksOf(
  value: unknown,
  files: ReadonlyMap<string, string>,
  depth = 0
): MessageBlock[] {
  if (depth > MAX_DEPTH) return [];
  return nodesOf(value).flatMap((node): MessageBlock[] => {
    const attrs = attrsOf(node);
    switch (node.type) {
      case 'paragraph':
      case 'heading':
        return [
          {
            type: 'text',
            heading: node.type === 'heading',
            spans: spansOf(node),
          },
        ];
      case 'bulletList':
      case 'orderedList':
        return [
          {
            type: 'list',
            start:
              node.type === 'bulletList'
                ? null
                : typeof attrs.start === 'number'
                  ? attrs.start
                  : 1,
            items: nodesOf(node.content).map(({ content }) =>
              blocksOf(content, files, depth + 1)
            ),
          },
        ];
      case 'media': {
        const { kind, mediaId } = attrs;
        if (kind !== 'image' && kind !== 'video') return [];
        return [
          {
            type: 'file',
            kind,
            url: files.get(String(mediaId)) ?? null,
            ratio: ratioOf(attrs),
          },
        ];
      }
      case 'youtube':
        return typeof attrs.videoId === 'string' &&
          youTubeId.test(attrs.videoId)
          ? [{ type: 'youtube', videoId: attrs.videoId }]
          : [];
      default:
        return [];
    }
  });
}

/** A message without formatting: its lines as they were typed. */
export const plainBlocks = (body: string): MessageBlock[] => [
  { type: 'text', heading: false, spans: [{ text: body }] },
];

export function parseMessage(json: Json): Message {
  const message = isRecord(json.message) ? json.message : {};
  const files = fileLinks(message);
  const body = requireString(message, 'body');
  const blocks = isRecord(message.content)
    ? blocksOf(message.content.content, files)
    : [];
  return {
    id: requireString(message, 'id'),
    createdAt: requireDate(message, 'createdAt'),
    title: requireString(message, 'title'),
    blocks: blocks.length > 0 ? blocks : plainBlocks(body),
  };
}
