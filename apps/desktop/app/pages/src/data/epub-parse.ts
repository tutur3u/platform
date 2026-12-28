import { posix } from 'node:path';
import { LumenError } from '../errors';
import { day, known, notRead, oneLine, withAbout } from './file-about';
import { pageBlocks, Passed } from './page-text';
import { RAW_MAX_TEXT } from './raw-types';
import type { Parts } from './slides-parse';
import { decodePart, down, everyTag, readXml, type Tag, tagsIn, wordsIn } from './xml-tree';

/** Where a link inside the book leads, without the place in that part. One that leaves the book finds no part. */
function place(from: string, to: string) {
  const path = to.split('#')[0]!;
  let plain = path;
  try { plain = decodeURIComponent(path); } catch { /* Written as it is. */ }
  return posix.join(posix.dirname(from), plain);
}

/** The words of a book in reading order: what it says about itself, and its chapters with headings, lists, tables, links and notes. */
export function parseEpub(parts: Parts) {
  const open = (name: string, page = false) => { const bytes = parts.get(name); return bytes && readXml(decodePart(bytes()), { page }); };
  const some = (name: string, page = false) => { try { return open(name, page); } catch { return undefined; } };
  const [root] = everyTag(open('META-INF/container.xml'), 'rootfile');
  const start = posix.normalize(root?.attributes.get('full-path') ?? '');
  // People edit these by hand, so one that is not quite well formed is read as a page is.
  const book = some(start) ?? open(start, true);
  if (!book) throw new LumenError('data_file_invalid');
  const files = new Map(tagsIn(down(book, 'manifest'), 'item').map((item) => [item.attributes.get('id') ?? '', { part: place(start, item.attributes.get('href') ?? ''), type: item.attributes.get('media-type') ?? '', properties: item.attributes.get('properties') ?? '' }]));
  const spine = down(book, 'spine');
  const contents = [...files.values()].find(({ properties }) => /\bnav\b/.test(properties));

  // Many books draw a title as an ordinary line. The list of chapters knows what it is.
  const titles = new Map<string, string>();
  const name = (from: string, to: string | undefined, title: string) => { const part = to && place(from, to); if (part && title && !titles.has(part)) titles.set(part, title); };
  if (contents) for (const link of everyTag([...everyTag(some(contents.part, true), 'nav')].find((nav) => (nav.attributes.get('type') ?? 'toc') === 'toc'), 'a')) name(contents.part, link.attributes.get('href'), oneLine(wordsIn(link)));
  const older = files.get(spine?.attributes.get('toc') ?? '')?.part;
  if (older) for (const point of everyTag(some(older), 'navPoint')) name(older, down(point, 'content')?.attributes.get('src'), oneLine(wordsIn(down(point, 'navLabel', 'text'))));

  // Fonts are often scrambled, and that locks nothing. A chapter that is means the book needs its shop's program.
  const locked = new Set([...everyTag(some('META-INF/encryption.xml'), 'CipherReference')].map((item) => place('x', item.attributes.get('URI') ?? '')));
  const chapters: string[] = [];
  const seen = new Set<string>(), missing: string[] = [], passed = new Passed();
  let length = 0, broken = false;
  for (const item of tagsIn(spine, 'itemref')) {
    if (length > RAW_MAX_TEXT) break;
    const file = files.get(item.attributes.get('idref') ?? '');
    if (!file || seen.has(file.part)) continue;
    const called = titles.get(file.part) || posix.basename(file.part);
    const known = parts.has(file.part);
    if (!known || !/html/i.test(file.type)) { missing.push(`${called} (${known ? 'not a text' : 'missing'})`); continue; }
    seen.add(file.part);
    if (locked.has(file.part)) throw new LumenError('data_file_locked');
    let page: Tag | undefined;
    try { page = open(file.part, true); } catch (error) {
      if (!(error instanceof LumenError) || error.code !== 'data_file_invalid') throw error;
      broken = true;
      missing.push(`${called} (damaged)`);
      continue;
    }
    passed.lists = file === contents;
    const blocks = pageBlocks(down(page, 'body') ?? page!, passed);
    // The page with the list of chapters counts when it says more than that.
    if (!blocks.length || (file === contents && blocks.every((text) => text.startsWith('#')))) continue;
    const title = titles.get(file.part);
    if (title && !blocks.some((text) => text.startsWith('#'))) {
      if (oneLine(blocks[0]!).toLowerCase() === title.toLowerCase()) blocks.shift();
      blocks.unshift(`# ${title}`);
    }
    const text = blocks.join('\n\n');
    chapters.push(text);
    length += text.length + 2;
  }
  if (!chapters.length && (broken || !seen.size)) throw new LumenError('data_file_invalid');

  missing.push(...passed.all);
  const about = down(book, 'metadata');
  // Older books keep these one step further down.
  const all = (key: string) => [...everyTag(about, key)].map((tag) => oneLine(wordsIn(tag))).filter(Boolean);
  const [described] = all('description');
  const plain = described?.includes('<') ? pageBlocks(readPage(described)).join(' ') : described;
  return withAbout([
    ...known({ title: all('title')[0], about: plain, keywords: all('subject').slice(0, 30).join(', '), author: all('creator').join(', ') }),
    ...(missing.length ? [notRead(missing)] : []), ['Publisher', all('publisher')[0]], ['Published', day(all('date')[0]) || all('date')[0]], ['Language', all('language')[0]],
    ['ISBN', all('identifier').filter((id) => /isbn|^97[89]/i.test(id)).map((id) => /(?:97[89][-\s]?)?\d(?:[-\s]?\d){8}[-\s]?[\dXx]$/.exec(id)?.[0]).find((id) => id && [10, 13].includes(id.replace(/[-\s]/g, '').length))],
  ], chapters.join('\n\n'));
}

/** Shops write a description as a piece of a web page. */
function readPage(text: string): Tag {
  try { return readXml(`<div>${text}</div>`, { page: true }); } catch { return { name: 'div', attributes: new Map(), inside: [text] }; }
}
