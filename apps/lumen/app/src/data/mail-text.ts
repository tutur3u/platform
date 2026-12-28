import { composed } from '../mind/names';
import { MAY_BE_HIDDEN } from './mail-notes';
import { BLOCKS, declared, lookOf, type Look, PLAIN, type Sheets, sight } from './mail-styles';

/** Names of character sets with one byte for a letter. Programs often give one of these to a text that is UTF-8. */
const ONE_BYTE = /^(?:us-?ascii|ascii|(?:x-)?unknown|x-user-defined|iso-?8859|latin|l\d|windows-125|cp-?125|x-cp125|koi8)/i;

/** Sets that write other letters with the signs of plain ones, so a text in them looks right and is not. */
const DISGUISED = /^(?:(?:x-|unicode-1-1-)?utf-?7|hz|iso-?2022)/;

/** The letters behind some bytes. A name that nobody knows, or a wrong one, must not make a whole mail unreadable. `doubt` is called when some of them can be wrong. */
export function letters(bytes: Uint8Array, charset = '', doubt?: () => void): string {
  const name = charset.trim().toLowerCase();
  let text: string | undefined;
  let decoder: InstanceType<typeof TextDecoder> | undefined;
  try { decoder = new TextDecoder(name || 'windows-1252'); } catch { /* No such character set, or one this runtime does not know. */ }
  if (!name || !decoder || ONE_BYTE.test(name)) try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* It is what it says. */ }
  if (decoder ? text === undefined && !name : text === undefined || DISGUISED.test(name)) doubt?.();
  text ??= (decoder ?? new TextDecoder('windows-1252')).decode(bytes);
  if (text.includes('\ufffd')) doubt?.();
  // Some write a letter and its accent apart. Searching finds only one of the two ways.
  return composed(text);
}

/** `=C3=A9` in a text, or `_` for a space in a line about the mail. */
export const quoted = (text: string) => Buffer.from(text.replace(/=[ \t]{0,80}\r?\n/g, '').replace(/=([0-9a-f]{2})/gi, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16))), 'latin1');

/** Letters that nobody sees or that turn the text around. Some of them can carry whole sentences that only a model reads. */
// oxlint-disable-next-line no-misleading-character-class -- Every entry is one code point or a range of them, none is a pair.
const UNSEEN_LETTERS = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0e\ufeff\uffa0\ufff0-\ufffb\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]+/gu;
/** Two that some languages and emojis need, but only one at a time and between letters. The third makes a sign an emoji. */
const JOINTS = /(?<![\p{L}\p{M}\p{N}\p{Extended_Pictographic}\ufe0f])[\u200c\u200d]+|[\u200c\u200d]+(?![\p{L}\p{M}\p{Extended_Pictographic}])|(?<=[\u200c\u200d])[\u200c\u200d]+|(?<![\p{Extended_Pictographic}0-9#*])\ufe0f+/gu;
const seenOnly = (text: string) => text.replace(UNSEEN_LETTERS, '').replace(JOINTS, '');
/** Only Lumen marks words that way. */
const COPIED = /\[\s{0,9}may\s{1,9}be\s{1,9}hidden\s{0,9}\]/gi;
const unmarked = (text: string) => text.replace(COPIED, '(may be hidden)');
/** Whether more was written in letters that nobody sees than the few that a flag needs. */
export const whispers = (text: string) => /[\ufe00-\ufe0e\u{e0000}-\u{e0fff}]{8}/u.test(text);

/** Nothing in a line about the mail may start a new line, turn the direction of the text around or be there without being seen. */
export const oneLine = (text: string) => unmarked(seenOnly(text.replace(/[\p{Cc}\p{Z}\u2800]+/gu, ' ')).replace(/ {2,}/g, ' ').trim());

/** What was noticed in a line that a person cannot see from it. */
export interface Noticed { doubt?: () => void; hidden?: () => void }
/** A line about the mail, whose other letters are written as `=?utf-8?B?…?=`. One letter can be cut between two of these. */
export function heading(raw: string, { doubt, hidden }: Noticed = {}) {
  const pieces: { bytes: Buffer; charset?: string }[] = [];
  const plain = (text: string) => { if (text) pieces.push({ bytes: Buffer.from(text, 'latin1') }); };
  let end = 0;
  for (const found of raw.matchAll(/=\?([^?\s]{1,60})\?([bq])\?([^?]{0,4000})\?=/gi)) {
    const between = raw.slice(end, found.index);
    const last = pieces.at(-1);
    // Space between two of them only parts them.
    const follows = last?.charset !== undefined && !between.trim();
    if (!follows) plain(between);
    const charset = found[1]!.split('*')[0]!.toLowerCase();
    const bytes = found[2]!.toLowerCase() === 'b' ? Buffer.from(found[3]!, 'base64') : quoted(found[3]!.replaceAll('_', ' '));
    if (follows && last.charset === charset) last.bytes = Buffer.concat([last.bytes, bytes]);
    else pieces.push({ bytes, charset });
    end = found.index + found[0].length;
  }
  plain(raw.slice(end));
  const text = pieces.map(({ bytes, charset }) => letters(bytes, charset, doubt)).join('');
  if (whispers(text)) hidden?.();
  return oneLine(text);
}

/** What stands behind the first word of a line, such as the name of a file: `attachment; filename="plan.pdf"`. */
export function details(raw = '') {
  const found = new Map<string, string>();
  const sent = new Map<string, string>();
  const parts: { name: string; at: number; coded: boolean; value: string }[] = [];
  for (const [, key, inside, plain] of raw.matchAll(/;\s{0,20}([^\s=;"]{1,60})\s{0,20}=\s{0,20}(?:"((?:[^"\\]|\\.){0,4000})"|([^;"]{0,4000}))/g)) {
    const value = inside?.replace(/\\(.)/g, '$1') ?? plain!.trim();
    // A long name can come in numbered parts, and with its character set in front.
    const [, name, at, coded] = /^([^*]+)(?:\*(\d{1,3}))?(\*?)$/.exec(key!.toLowerCase()) ?? [];
    if (!name) continue;
    if (at === undefined && !coded) { if (!found.has(name)) { found.set(name, heading(value)); sent.set(name, value); } }
    else parts.push({ name, at: Number(at ?? 0), coded: Boolean(coded), value });
  }
  for (const name of new Set(parts.map((part) => part.name))) {
    const own = parts.filter((part) => part.name === name).sort((a, b) => a.at - b.at);
    const [, charset = '', rest] = (own[0]!.coded && /^([^']{0,60})'[^']{0,60}'([\s\S]*)$/.exec(own[0]!.value)) || [];
    const bytes = own.map(({ value, coded }, index) => {
      const text = index === 0 && rest !== undefined ? rest : value;
      return Buffer.from(coded ? text.replace(/%([0-9a-f]{2})/gi, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16))) : text, 'latin1');
    });
    found.set(name, oneLine(letters(Buffer.concat(bytes), charset)));
  }
  return { is: (raw.split(';', 1)[0] ?? '').trim().toLowerCase(), get: (name: string) => found.get(name), /** The same as it was sent, to compare it with the text. */ exact: (name: string) => sent.get(name) ?? found.get(name) };
}

const LEFT_OUT = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'NOEMBED', 'NOFRAMES', 'OBJECT', 'EMBED', 'SVG', 'TEMPLATE', 'HEAD', 'TITLE', 'META', 'LINK']);
interface Knot { nodeType: number; nodeName: string; textContent: string | null; childNodes: Iterable<Knot>; getAttribute?(name: string): string | null; hasAttribute?(name: string): boolean }

/** What a page has besides its words. `links`: where it leads, and the pictures it shows from inside the email. `pictures`: how many without a description. */
export interface Seen { links: Set<string>; pictures: number; /** Words that a person does not see were left out. */ hidden?: boolean; /** Some of the words may be out of sight. */ unsure?: boolean; /** A link goes elsewhere than it says. */ leads?: boolean; /** The end of the page was reached. */ ended?: boolean }
const WORDS = /[\p{L}\p{N}]/u;
const hostOf = (address: string) => /^(?:https?:\/\/)?(?:[^\s/@]{1,200}@)?(?:www\.)?((?:[a-z0-9-]{1,63}\.){1,9}[a-z]{2,24})(?=[/:?#]|$)/i.exec(address.trim())?.[1]?.toLowerCase();
/** Whether a link names one place and goes to another. */
function misleads(shown: string, to: string) {
  const [says, goes] = [/^\s*(?:https?:\/\/|www\.)\S+\s*$/i.test(shown) ? hostOf(shown) : undefined, /^https?:/i.test(to) ? hostOf(to) : undefined];
  return Boolean(says && goes) && says !== goes && !says!.endsWith(`.${goes}`) && !goes!.endsWith(`.${says}`);
}

/** Stands for `MAY_BE_HIDDEN` until the text is tidy, so that no words of a sender can pass for it. */
const MARK = '\ue010';
/** Where such words end. `marked` takes it out again. */
const OVER = '\ue011';
const SIGNS = /[\ue010\ue011]/g;
/** Letters after which the mark comes again. A part of a text that is sent to a model is longer than that. */
const EVERY = 160;

/** The words of a mail that is written as a web page, as a person sees them. Nothing it names is loaded. `end`: the id of an element behind all words. */
export function pageWords(page: Knot, seen: Seen, sheets?: Sheets, end?: string) {
  const words: string[] = [];
  /** Letters since the last mark in this line. */
  let since = Number.POSITIVE_INFINITY;
  /** The mark counts up to the end of its line. Whether there was one to end. */
  const over = () => {
    const open = since !== Number.POSITIVE_INFINITY;
    if (open) words.push(OVER);
    since = Number.POSITIVE_INFINITY;
    return open;
  };
  const say = (text: string, how: 'seen' | 'unsure') => {
    if (!WORDS.test(text)) { words.push(text); return; }
    if (how === 'seen') { words.push(over() ? `\n${text}` : text); return; }
    seen.unsure = true;
    if (/^\s/.test(text)) words.push(' ');
    for (const piece of text.trimStart().match(/\S{1,100}\s*/g)!) {
      if (since + piece.length > EVERY) { words.push(MARK); since = 0; }
      words.push(piece);
      since += piece.length;
    }
  };
  // By hand and not by a function that calls itself: a mail can be deeper than that allows.
  const waiting: ([Knot, Look] | string | (() => void))[] = [[page, PLAIN]];
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    if (typeof next === 'string') { if (next.includes('\n')) over(); words.push(next); continue; }
    if (typeof next === 'function') { next(); continue; }
    const [knot, around] = next;
    if (knot.nodeType === 3) {
      // `tidy` makes a new line of U+0085, which is no space for `\s`.
      const text = (knot.textContent ?? '').replace(/[\s\u0085\ue010\ue011]+/g, ' ');
      const how = sight(around);
      if (how !== 'hidden') say(text, how);
      else if (WORDS.test(text)) seen.hidden = true;
      continue;
    }
    if (knot.nodeType !== 1) continue;
    const name = knot.nodeName.toUpperCase();
    if (LEFT_OUT.has(name)) continue;
    const attribute = (key: string) => knot.getAttribute?.(key);
    if (end && attribute('id') === end) { seen.ended = true; continue; }
    const style = declared(attribute('style') ?? '');
    const look = lookOf(name, style, around, attribute, sheets);
    if (name === 'BR') { if (!look.gone) waiting.push('\n'); continue; }
    if (name === 'IMG') {
      const alt = oneLine(attribute('alt') ?? '').replace(SIGNS, '').slice(0, 500);
      // One that nobody sees only tells the sender that the email was opened. Its style counts more than what stands beside it.
      const tiny = ['width', 'height'].some((side) => /^\s*[0-2](?:\.\d{1,9})?(?:px)?\s*$/.test(style.get(side) ?? attribute(side) ?? ''));
      if (tiny || look.gone || !look.shown) { if (WORDS.test(alt)) seen.hidden = true; continue; }
      const from = (attribute('src') ?? '').trim();
      if (/^cid:/i.test(from)) seen.links.add(from);
      if (alt) say(`[Picture: ${alt}]`, look.unsure ? 'unsure' : 'seen');
      else seen.pictures += 1;
      continue;
    }
    if (name === 'A') {
      const to = (attribute('href') ?? '').trim();
      seen.links.add(to);
      const start = words.length;
      waiting.push(() => { if (words.length - start < 20 && misleads(words.slice(start).join('').replace(SIGNS, '').slice(0, 2_000), to)) seen.leads = true; });
    }
    const block = BLOCKS.has(name) && !look.gone;
    if (block) { over(); words.push(name === 'LI' ? '\n- ' : '\n'); }
    waiting.push(block ? '\n' : (name === 'TD' || name === 'TH') && !look.gone ? '\t' : '');
    for (const child of [...knot.childNodes].reverse()) waiting.push([child, look]);
  }
  return words.join('');
}

/** Signs that change a number: `-5`, `5%`, `1.500`. For a moment they stand as letters, so that they are not dropped like other signs. */
const NUMBERS = { '.': '\ue000', ',': '\ue001', '-': '\ue002', '\u2212': '\ue002', '%': '\ue003' } as Record<string, string>;
/** The words alone, to tell whether two versions of a mail say the same. An address where the page leads too is no difference. */
export const spoken = (text: string, links: Set<string>) => text
  .replace(/<?(?:https?:\/\/|mailto:)[^\s<>"]{1,4000}>?/gi, (address) => links.has(address.replace(/^<|[>).,;:!?]{1,9}$/g, '')) ? ' ' : address)
  .replace(/\[(cid:[^\]\s]{1,200})\]/gi, (all, picture: string) => links.has(picture) ? ' ' : all).replace(/\[(?:image|picture): ([^\]\n]{0,500})\]/gi, ' $1 ')
  .replace(/(?<=\d)[.,](?=\d)|(?<![\p{L}\p{N}])[-\u2212](?=\d)|(?<=\d)%/gu, (sign) => NUMBERS[sign]!)
  .toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Sc}\ue000-\ue003]+/gu, ' ').trim();

/** Without letters that nobody sees, and with no more than one empty line at a time. */
export const tidy = (text: string) => unmarked(seenOnly(text.replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, '\n')).split('\n').map((line) => line.replace(/\u00a0/g, ' ').trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim());

/** Writes the marks into a text that is tidy. Whatever made a new line in it, none with words that may be hidden goes without one. */
export const marked = (text: string) => unmarked(text.replace(/\ue010[^\ue011]*/g, (part) => part.replace(/\n(?=[^\n\ue010]*[\p{L}\p{N}])/gu, `\n${MARK}`))
  .replaceAll(OVER, '').split('\n').map((line) => line.trimEnd()).join('\n')).trim().replaceAll(MARK, `${MAY_BE_HIDDEN} `);
