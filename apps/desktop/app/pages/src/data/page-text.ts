import { linked, oneLine, unread } from './file-about';
import { type Tag, tagsIn, wordsIn } from './xml-tree';

/** What is not shown as text, or runs. */
const LEFT_OUT = new Set(['head', 'script', 'style', 'template', 'noscript', 'svg', 'iframe', 'object', 'embed', 'audio', 'video', 'canvas', 'form', 'rp', 'rt']);
const UNSEEN = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)/i;
const BLOCKS = new Set(['address', 'article', 'aside', 'blockquote', 'body', 'center', 'dd', 'details', 'div', 'dl', 'dt', 'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'ul']);
const COLUMNS = 100;

const PLAYED = new Set(['iframe', 'object', 'embed', 'audio', 'video', 'canvas']);

/** What was passed over in the pages. */
export class Passed {
  pictures = 0;
  objects = 0;
  readonly parts = new Set<string>();
  /** Lists of chapters are left out of a page that also has words of its own. */
  lists = false;
  get all() { return [...this.parts, ...unread(this.pictures, this.objects)]; }
}

/** Whether something is no text for a person. What it is instead is noted. */
function leftOut(item: Tag, passed: Passed) {
  if (item.attributes.has('hidden') || UNSEEN.test(item.attributes.get('style') ?? '')) { if (wordsIn(item).trim()) passed.parts.add('hidden text'); return true; }
  if (item.name === 'svg') passed.pictures += 1;
  else if (PLAYED.has(item.name)) passed.objects += 1;
  else if (item.name === 'form') passed.parts.add('a form');
  return LEFT_OUT.has(item.name) || (passed.lists && item.name === 'nav');
}
/** The words of a text whose spaces and lines count. */
const exact = (tag: Tag, passed: Passed): string => tag.inside.map((item) => typeof item === 'string' ? item : leftOut(item, passed) ? '' : item.name === 'br' ? '\n' : exact(item, passed)).join('');

/** What stands in a page or a part of one, each paragraph, list or table as a text of its own. */
export function pageBlocks(tag: Tag, passed = new Passed()): string[] {
  const found: string[] = [];
  let line = '';
  const end = () => {
    const text = line.replace(/ {2,}/g, ' ').replace(/ ?\n ?/g, '\n').trim();
    if (text) found.push(text);
    line = '';
  };
  const inline = (from: Tag) => {
    for (const item of from.inside) {
      if (typeof item === 'string') line += item.replace(/[\s\u00a0]+/g, ' ');
      else if (leftOut(item, passed)) continue;
      else if (item.name === 'br') line += '\n';
      else if (item.name === 'img') {
        // What somebody wrote about a picture for a person who cannot see it.
        const text = oneLine(item.attributes.get('alt') ?? '');
        if (text) { end(); found.push(`Picture: ${text}`); } else passed.pictures += 1;
      } else if (item.name === 'a') {
        const [before, at] = [line, found.length];
        line = '';
        inline(item);
        // The mark of a note, which stands further down in the book.
        if (item.attributes.get('type')?.includes('noteref')) line = `[${line.trim().replace(/^\[|\]$/g, '')}]`;
        const text = line.trim() ? line.replace(/\S[^]*\S|\S/, (words) => linked(words, item.attributes.get('href') ?? '')) : line;
        if (found.length > at && before.trim()) found.splice(at, 0, before.trim());
        line = found.length > at ? text : before + text;
      } else if (BLOCKS.has(item.name)) { end(); found.push(...block(item, passed)); } else inline(item);
    }
  };
  inline(tag);
  end();
  return found;
}

function* rows(tag: Tag): Generator<Tag> {
  for (const item of tagsIn(tag)) {
    if (item.name === 'tr') yield item;
    else if (['thead', 'tbody', 'tfoot'].includes(item.name)) yield* rows(item);
  }
}

function block(tag: Tag, passed: Passed): string[] {
  const heading = /^h([1-6])$/.exec(tag.name);
  if (heading) { const text = oneLine(pageBlocks(tag, passed).join('\n')); return text ? [`${'#'.repeat(Number(heading[1]))} ${text}`] : []; }
  if (tag.name === 'pre') { const text = exact(tag, passed).replace(/^\s*\n/, '').trimEnd(); return text ? [text] : []; }
  if (tag.name === 'ul' || tag.name === 'ol') {
    let number = (Number.parseInt(tag.attributes.get('start') ?? '', 10) || 1) - 1;
    const lines = tagsIn(tag, 'li').flatMap((item) => {
      number += 1;
      const [first = '', ...more] = pageBlocks(item, passed);
      const mark = tag.name === 'ol' ? `${number}. ` : '- ';
      return first ? [mark + first, ...more].map((text, at) => (at ? '  ' : '') + text.replaceAll('\n', '\n  ')) : [];
    });
    return lines.length ? [lines.join('\n')] : [];
  }
  if (tag.name === 'table') {
    const lines = [...rows(tag)].map((row) => {
      const cells: string[] = [];
      for (const cell of tagsIn(row)) {
        if (cell.name !== 'td' && cell.name !== 'th') continue;
        if (cells.length >= COLUMNS) { if (wordsIn(cell).trim()) passed.parts.add('the columns of a table after the first 100'); continue; }
        cells.push(oneLine(pageBlocks(cell, passed).join('\n')));
        for (let wide = Number.parseInt(cell.attributes.get('colspan') ?? '1', 10); wide > 1 && cells.length < COLUMNS; wide -= 1) cells.push('');
      }
      return cells.join('\t').trimEnd();
    }).filter((line) => line.trim());
    return [...tagsIn(tag, 'caption').flatMap((caption) => pageBlocks(caption, passed)), ...(lines.length ? [lines.join('\n')] : [])];
  }
  return pageBlocks(tag, passed);
}
