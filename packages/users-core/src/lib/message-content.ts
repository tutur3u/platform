/**
 * The formatted text of a message to parents: what the editor writes, the
 * server checks and the parent app shows. Nodes are named as in ProseMirror
 * documents, so an editor reads and writes them as they are. Anything not
 * listed here is refused, so no other markup ever reaches a family.
 */

export const MESSAGE_LIMITS = {
  title: 120,
  /** Counted on the plain text, without the formatting. */
  text: 2000,
  images: 10,
  videos: 1,
  youtube: 5,
  imageBytes: 10 * 1024 * 1024,
  videoBytes: 100 * 1024 * 1024,
} as const;

export const MESSAGE_MEDIA_TYPES = {
  image: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
  video: ['video/mp4', 'video/quicktime'],
} as const;

export type MessageMediaKind = keyof typeof MESSAGE_MEDIA_TYPES;

export type MessageMark =
  | { type: 'bold' | 'italic' | 'underline' }
  | { type: 'link'; attrs: { href: string } };
export type MessageInline =
  | { type: 'text'; text: string; marks?: MessageMark[] }
  | { type: 'hardBreak' };
export type MessageMedia = {
  type: 'media';
  attrs: {
    mediaId: string;
    kind: MessageMediaKind;
    width: number;
    height: number;
  };
};
export type MessageListItem = { type: 'listItem'; content: MessageBlock[] };
export type MessageBlock =
  | { type: 'paragraph'; content?: MessageInline[] }
  | { type: 'heading'; attrs: { level: 2 }; content?: MessageInline[] }
  | { type: 'bulletList'; content: MessageListItem[] }
  | {
      type: 'orderedList';
      attrs: { start: number };
      content: MessageListItem[];
    }
  | MessageMedia
  | { type: 'youtube'; attrs: { videoId: string } };
export type MessageContent = { type: 'doc'; content: MessageBlock[] };

const MAX_DEPTH = 6;
const MAX_LENGTH = 50_000;
const MAX_EDGE = 20_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const YOUTUBE_ID = /^[\w-]{11}$/u;

class ContentError extends Error {}
const refuse = (): never => {
  throw new ContentError('Unsupported message content');
};
type Raw = Record<string, unknown>;
const record = (value: unknown): Raw =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Raw)
    : refuse();
const list = (value: unknown): unknown[] =>
  value === undefined ? [] : Array.isArray(value) ? value : refuse();
const whole = (value: unknown, max: number) =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 1 &&
  value <= max
    ? value
    : refuse();

/** A web, mail or phone link as it is stored, or null. */
export function messageLink(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2000) return null;
  try {
    const { href, protocol } = new URL(value.trim());
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(protocol)
      ? href
      : null;
  } catch {
    return null;
  }
}

function mark(value: unknown): MessageMark {
  const { attrs, type } = record(value);
  if (type === 'bold' || type === 'italic' || type === 'underline') {
    return { type };
  }
  if (type !== 'link') return refuse();
  return {
    type,
    attrs: { href: messageLink(record(attrs).href) ?? refuse() },
  };
}

function inline(value: unknown): MessageInline {
  const node = record(value);
  if (node.type === 'hardBreak') return { type: 'hardBreak' };
  if (node.type !== 'text' || typeof node.text !== 'string' || !node.text) {
    return refuse();
  }
  const marks = list(node.marks).map(mark);
  return { type: 'text', text: node.text, ...(marks.length > 0 && { marks }) };
}

function words(value: unknown) {
  const content = list(value).map(inline);
  return content.length > 0 ? { content } : {};
}

function items(value: unknown, depth: number): MessageListItem[] {
  const content = list(value).map((item): MessageListItem => {
    const { content: blocks, type } = record(item);
    if (type !== 'listItem') return refuse();
    return {
      type,
      content: list(blocks).map((child) => block(child, depth + 1)),
    };
  });
  return content.length > 0 ? content : refuse();
}

function block(value: unknown, depth: number): MessageBlock {
  const { attrs, content, type } = record(value);
  if (depth > MAX_DEPTH) return refuse();
  // Lists hold text only, so a file always has the full width.
  if (depth > 0 && (type === 'media' || type === 'youtube')) return refuse();
  switch (type) {
    case 'paragraph':
      return { type, ...words(content) };
    case 'heading':
      return depth > 0
        ? { type: 'paragraph', ...words(content) }
        : { type, attrs: { level: 2 }, ...words(content) };
    case 'bulletList':
      return { type, content: items(content, depth) };
    case 'orderedList':
      return {
        type,
        attrs: { start: whole(record(attrs).start, 9999) },
        content: items(content, depth),
      };
    case 'media': {
      const { height, kind, mediaId, width } = record(attrs);
      if (kind !== 'image' && kind !== 'video') return refuse();
      if (typeof mediaId !== 'string' || !UUID.test(mediaId)) return refuse();
      return {
        type,
        attrs: {
          mediaId,
          kind,
          width: whole(width, MAX_EDGE),
          height: whole(height, MAX_EDGE),
        },
      };
    }
    case 'youtube': {
      const { videoId } = record(attrs);
      if (typeof videoId !== 'string' || !YOUTUBE_ID.test(videoId)) {
        return refuse();
      }
      return { type, attrs: { videoId } };
    }
    default:
      return refuse();
  }
}

const isBlank = (node: MessageBlock | undefined) =>
  node?.type === 'paragraph' &&
  (node.content ?? []).every(
    (part) => part.type === 'hardBreak' || part.text.trim() === ''
  );

/**
 * The content with only what a message may have, or null when it has anything
 * else. Empty lines around the message are dropped.
 */
export function parseMessageContent(value: unknown): MessageContent | null {
  try {
    const { content, type } = record(value);
    if (type !== 'doc') return null;
    const blocks = list(content).map((node) => block(node, 0));
    while (isBlank(blocks[0])) blocks.shift();
    while (isBlank(blocks.at(-1))) blocks.pop();
    const count = messageMediaCount({ type, content: blocks });
    return count.images > MESSAGE_LIMITS.images ||
      count.videos > MESSAGE_LIMITS.videos ||
      count.youtube > MESSAGE_LIMITS.youtube ||
      JSON.stringify(blocks).length > MAX_LENGTH
      ? null
      : { type, content: blocks };
  } catch (error) {
    if (error instanceof ContentError) return null;
    throw error;
  }
}

export function messageMediaCount({ content }: MessageContent) {
  const count = { images: 0, videos: 0, youtube: 0 };
  for (const node of content) {
    if (node.type === 'youtube') count.youtube++;
    if (node.type === 'media') {
      count[node.attrs.kind === 'image' ? 'images' : 'videos']++;
    }
  }
  return count;
}

export const messageMediaIds = ({ content }: MessageContent) => [
  ...new Set(
    content.flatMap((node) =>
      node.type === 'media' ? [node.attrs.mediaId] : []
    )
  ),
];

export const youTubeLink = (videoId: string) =>
  `https://www.youtube.com/watch?v=${videoId}`;

/** The video a YouTube address leads to, or null for any other text. */
export function youTubeVideoId(value: string): string | null {
  let url: URL;
  try {
    const text = value.trim();
    url = new URL(/^https?:\/\//iu.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^(?:www|m|music)\./u, '');
  const [first, second] = url.pathname.split('/').filter(Boolean);
  const id =
    host === 'youtu.be'
      ? first
      : host === 'youtube.com' || host === 'youtube-nocookie.com'
        ? ['embed', 'shorts', 'live', 'v'].includes(first ?? '')
          ? second
          : first === 'watch'
            ? url.searchParams.get('v')
            : null
        : null;
  return id && YOUTUBE_ID.test(id) ? id : null;
}

const lineOf = (content: MessageInline[] = []) =>
  content.map((part) => (part.type === 'text' ? part.text : '\n')).join('');

/** What lists and apps without formatting show for a file. */
export const MEDIA_TEXT = { image: '[Hình ảnh]', video: '[Video]' } as const;

function linesOf(node: MessageBlock): string[] {
  switch (node.type) {
    case 'paragraph':
    case 'heading':
      return [lineOf(node.content)];
    case 'bulletList':
    case 'orderedList':
      return node.content.flatMap((item, index) => {
        const sign =
          node.type === 'bulletList' ? '•' : `${node.attrs.start + index}.`;
        return item.content
          .flatMap(linesOf)
          .map((line, row) => (row === 0 ? `${sign} ${line}` : `  ${line}`));
      });
    case 'media':
      return [MEDIA_TEXT[node.attrs.kind]];
    case 'youtube':
      return [youTubeLink(node.attrs.videoId)];
  }
}

/** The message as plain text. */
export const messageText = ({ content }: MessageContent) =>
  content.flatMap(linesOf).join('\n').trim();

/** Plain text as the editor opens it: a paragraph per line. */
export const contentOfText = (text: string): MessageContent => ({
  type: 'doc',
  content: text.split('\n').map((line) => ({
    type: 'paragraph',
    ...(line && { content: [{ type: 'text', text: line }] }),
  })),
});

/** Whether the plain text says everything, so nothing else needs storing. */
export const isPlainMessage = ({ content }: MessageContent) =>
  content.every(
    (node) =>
      node.type === 'paragraph' &&
      (node.content ?? []).every((part) => part.type === 'text' && !part.marks)
  );
