import { oneLine, withAbout } from './file-about';
import { openDocument, OpenText, TOO_LONG, value } from './open-document';
import { RAW_MAX_TEXT } from './raw-types';
import type { Parts } from './slides-parse';
import { down, everyTag, tagsIn } from './xml-tree';

/** The words of an OpenDocument presentation, slide by slide: the title, texts, tables, comments and what the speaker noted. */
export function parseOdp(parts: Parts) {
  const document = openDocument(parts, 'presentation');
  const reader = new OpenText(document);
  const hidden = new Set([...everyTag(document.styles[0], 'style')].filter((style) => value(down(style, 'drawing-page-properties'), 'visibility') === 'hidden').map((style) => value(style, 'name')));
  const slides: string[] = [];
  let length = 0;
  for (const [index, page] of tagsIn(document.body, 'page').entries()) {
    if (length > RAW_MAX_TEXT) break;
    const lines: string[] = [];
    let title = '', notes = '';
    for (const item of tagsIn(page)) {
      const text = item.name === 'notes' ? tagsIn(item).flatMap((part) => value(part, 'class') === 'page-number' ? [] : reader.block(part)).join('\n') : reader.block(item).join('\n');
      if (item.name === 'notes') notes = text;
      else if (value(item, 'class') === 'title' && !title) title = oneLine(text);
      else if (text) lines.push(text);
    }
    if (notes) lines.push(`Notes: ${notes}`);
    // A slide with nothing but pictures has nothing to read. The numbers of the others tell that it is there.
    if (!title && !lines.length) continue;
    const text = [`Slide ${index + 1}${hidden.has(value(page, 'style-name')) ? ' (hidden)' : ''}${title && `: ${title}`}`, ...lines].join('\n');
    slides.push(text);
    length += text.length + 2;
  }
  if (document.cut) reader.miss(TOO_LONG);
  return withAbout([...document.about, ...reader.about], slides.join('\n\n'));
}
