import { parseHttpUrl } from '../../logic/shared/url';
import type {
  ParsedHttpsSlideUrl,
  SlidesEditableDeck,
  SlidesMarkdownSlide,
  SlidesParsedContent,
  SlidesSaveRequest,
} from './editTypes';

export const SLIDES_CONTENT_SCHEMA = 'slides';
export const SLIDES_CONTENT_SCHEMA_VERSION = 1 as const;
export const SLIDES_TITLE_MAX_LENGTH = 200;

const SLIDE_SEPARATOR = /^ {0,3}---[ \t]*$/;
const NOTES_SEPARATOR = /^ {0,3}<!-- notes -->[ \t]*$/;
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})([\s\S]*)$/;
const BLANK_SUFFIX = /^[ \t]*$/;
const LINE_PATTERN = /([^\r\n]*)(\r\n|\r|\n|$)/y;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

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

function deepClonePlainValue<T>(value: T): T {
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

    if (isPlainRecord(frame.source) && isPlainRecord(frame.target)) {
      for (const key of Object.keys(frame.source)) {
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
 * Validates that a loaded Office item is a readable Slides v1 deck.
 * Returns `{ supported: false }` whenever the item cannot be read completely,
 * so unknown schemas, versions, kinds, or unloaded payloads are never saved over.
 * Any sibling keys on a v1 `content` object are retained verbatim in `extraContent`.
 */
export function parseSlidesDeckContent(
  deck: SlidesEditableDeck | null
): SlidesParsedContent {
  if (!deck) return { supported: false };
  if (deck.kind !== SLIDES_CONTENT_SCHEMA) return { supported: false };
  if (deck.hasContent === false) return { supported: false };

  const schema = deck.contentSchema ?? '';
  if (schema === '') {
    if (deck.content !== null) return { supported: false };
    return { supported: true, markdown: '', extraContent: null };
  }

  if (
    schema !== SLIDES_CONTENT_SCHEMA ||
    deck.contentSchemaVersion !== SLIDES_CONTENT_SCHEMA_VERSION
  ) {
    return { supported: false };
  }

  if (deck.content === null) {
    return { supported: true, markdown: '', extraContent: null };
  }

  if (!isPlainRecord(deck.content)) {
    return { supported: false };
  }

  const rawMarkdown = deck.content.markdown;
  if (typeof rawMarkdown !== 'string') {
    return { supported: false };
  }

  let extraContent: Record<string, unknown> | null = null;
  for (const key of Object.keys(deck.content)) {
    if (key === 'markdown') continue;
    if (!extraContent) extraContent = {};
    setSafeProperty(extraContent, key, deepClonePlainValue(deck.content[key]));
  }

  return {
    supported: true,
    markdown: rawMarkdown,
    extraContent,
  };
}

/**
 * Builds the `content` object to send back to the server, preserving every
 * non-markdown own key that was loaded on the deck as plain data alongside the
 * updated raw markdown string.
 */
export function serializeSlidesContent(
  markdown: string,
  extraContent: Readonly<Record<string, unknown>> | null
): Record<string, unknown> {
  if (!extraContent) {
    return { markdown };
  }
  const next: Record<string, unknown> = {};
  for (const key of Object.keys(extraContent)) {
    if (key === 'markdown') continue;
    setSafeProperty(next, key, deepClonePlainValue(extraContent[key]));
  }
  setSafeProperty(next, 'markdown', markdown);
  return next;
}

/**
 * Builds the exact request payload expected by
 * `PUT /api/v1/workspaces/:wsId/office/items/:itemId/content`.
 */
export function buildSlidesSaveRequest(params: {
  itemId: string;
  markdown: string;
  baseRevision: number;
  extraContent: Readonly<Record<string, unknown>> | null;
}): SlidesSaveRequest {
  return {
    itemId: params.itemId,
    body: {
      content: serializeSlidesContent(params.markdown, params.extraContent),
      content_schema_version: SLIDES_CONTENT_SCHEMA_VERSION,
      base_revision: params.baseRevision,
      checkpoint: true,
    },
  };
}

/** Optimistic revision saves require a positive safe integer revision. */
export function isSavableSlidesRevision(revision: number): boolean {
  return Number.isSafeInteger(revision) && revision > 0;
}

/**
 * Splits a Markdown deck identically to Flutter `slides_deck.dart` and
 * `packages/office-slides-core/markdown.ts`.
 * Raw line endings (`\r\n`, `\r`, `\n`) and whitespace inside slides and notes
 * are preserved verbatim.
 */
export function parseMarkdownDeckWithOffsets(
  source: string
): SlidesMarkdownSlide[] {
  const slides: SlidesMarkdownSlide[] = [];
  let slideStart = 0;
  let notesDelimiterStart: number | null = null;
  let notesContentStart: number | null = null;
  let openFence: string | null = null;

  const finishSlide = (end: number) => {
    const markdown = source.slice(slideStart, notesDelimiterStart ?? end);
    const speakerNotes =
      notesContentStart === null ? '' : source.slice(notesContentStart, end);
    if (markdown.trim().length > 0 || speakerNotes.trim().length > 0) {
      slides.push({ markdown, speakerNotes, startOffset: slideStart });
    }
    notesDelimiterStart = null;
    notesContentStart = null;
  };

  let position = 0;
  while (position <= source.length) {
    LINE_PATTERN.lastIndex = position;
    const match = LINE_PATTERN.exec(source);
    if (!match) break;

    const line = match[1] ?? '';
    const lineStart = match.index;
    const lineEnd = lineStart + match[0].length;
    const fence = FENCE_LINE.exec(line);
    const fenceRun = fence?.[1] ?? null;
    const suffix = fence?.[2] ?? '';

    if (openFence !== null) {
      if (
        fenceRun !== null &&
        fenceRun[0] === openFence[0] &&
        fenceRun.length >= openFence.length &&
        BLANK_SUFFIX.test(suffix)
      ) {
        openFence = null;
      }
    } else if (
      fenceRun !== null &&
      (fenceRun[0] === '~' || !suffix.includes('`'))
    ) {
      openFence = fenceRun;
    } else if (SLIDE_SEPARATOR.test(line)) {
      finishSlide(lineStart);
      slideStart = lineEnd;
    } else if (notesDelimiterStart === null && NOTES_SEPARATOR.test(line)) {
      notesDelimiterStart = lineStart;
      notesContentStart = lineEnd;
    }

    if (lineEnd >= source.length) break;
    position = lineEnd;
  }

  finishSlide(source.length);
  return slides;
}

export function slideStartOffsets(source: string): number[] {
  return parseMarkdownDeckWithOffsets(source).map((slide) => slide.startOffset);
}

export function slideIndexAtOffset(source: string, offset: number): number {
  const slides = parseMarkdownDeckWithOffsets(source);
  let index = 0;
  for (let i = 0; i < slides.length; i += 1) {
    const slide = slides[i];
    if (slide && slide.startOffset <= offset) {
      index = i;
    }
  }
  return index;
}

/**
 * Appends a new slide heading following Flutter `appendSlide`:
 * trims trailing whitespace, adds `\n\n---\n\n` when non-empty, then `# <heading>\n`.
 */
export function appendSlide(
  source: string,
  heading: string
): { readonly text: string; readonly caretOffset: number } {
  const trimmed = source.trimEnd();
  const prefix = trimmed.length === 0 ? '' : `${trimmed}\n\n---\n\n`;
  const text = `${prefix}# ${heading}\n`;
  return { text, caretOffset: text.length };
}

/** Recognizes optimistic-lock revision conflict errors thrown by callers. */
export function isSlidesConflictError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as {
    statusCode?: unknown;
    status?: unknown;
    code?: unknown;
    name?: unknown;
  };
  return (
    candidate.statusCode === 409 ||
    candidate.status === 409 ||
    candidate.code === 'conflict' ||
    candidate.name === 'OfficeRevisionConflictError' ||
    candidate.name === 'OfficeRevisionConflict'
  );
}

/**
 * Validates an external link or checked image URL using the shared URL parser
 * and strictly requires `https`.
 */
export function parseHttpsSlideUrl(
  raw: string | null | undefined
): ParsedHttpsSlideUrl | null {
  const parsed = parseHttpUrl(raw);
  if (!parsed || parsed.scheme !== 'https') return null;
  return { href: parsed.href, host: parsed.host };
}
