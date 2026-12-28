import {
  type JSONContent,
  textSchema,
  toPage,
} from '../../components/formatted-text';
import {
  type Lost,
  toMarkdown,
} from '../../components/formatted-text/to-markdown';
import type { MessageKey } from '../../i18n/en';
import type { Draft } from '../../office/saver';
import type { Saved } from '../../this-mac';
import type { DocText } from './text';

export interface ReadyFile {
  bytes: Uint8Array;
  lost: Lost[];
}
/** What a Markdown file can't hold, in words. */
export const LOST = {
  look: 'docs.save.lost.look',
  toggle: 'docs.save.lost.toggle',
  kept: 'docs.save.lost.kept',
  table: 'docs.save.lost.table',
  half: 'docs.save.lost.half',
} as const satisfies Record<Lost, MessageKey>;
/** What the app has answered. "Saved" closes the window, so it isn't among them. */
export const ANSWERS = {
  cancelled: 'docs.save.cancelled',
  busy: 'docs.save.busy',
  wrong_ending: 'docs.save.wrongEnding',
  too_large: 'docs.save.tooLarge',
  disk_full: 'docs.save.diskFull',
  unknown: 'docs.save.unknown',
  failed: 'docs.save.failed',
} as const satisfies Record<Exclude<Saved, 'saved'>, MessageKey>;

/** The title and the text that are on the screen, and nothing else of the document. */
export function markdownFile(
  { title, content }: Draft<DocText>,
  kept: (node: JSONContent) => string
): ReadyFile {
  const page = toPage(content.json(), textSchema());
  if (!page) throw new Error('The text is not built like one');
  const { text, lost } = toMarkdown(title, page, kept);
  return { bytes: new TextEncoder().encode(text), lost };
}
