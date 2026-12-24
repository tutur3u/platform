import { plainText } from '../domain/plain-text';
import { hostOf, publicUrl } from '../net/public-address';
import { inFull, onlyKnown } from './drawn';
import type { WebPage } from './types';

export const ADDRESS = /https?:\/\/[^\s<>"'`]+/gi;
const ENDS = '.,;:!?)]}*_\'"`>|';
/** An address without the signs that end a sentence. */
export function addressIn(found: string) {
  let end = found.length;
  while (end && ENDS.includes(found[end - 1]!)) end -= 1;
  return found.slice(0, end);
}

const NAMED: Record<string, string> = { colon: ':', sol: '/', period: '.', bsol: '\\', lsqb: '[', rsqb: ']', lbrack: '[', rbrack: ']', lpar: '(', rpar: ')', commat: '@', amp: '&' };
const decoded = (text: string) => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{3,6}));/gi, (whole, number?: string, hex?: string, name?: string) => {
  if (name) return NAMED[name.toLowerCase()] ?? whole;
  const sign = number ? Number(number) : Number.parseInt(hex!, 16);
  return sign > 31 && sign < 127 ? String.fromCharCode(sign) : whole;
}).replace(/\\([:/.@&])/g, '$1');
/** Markdown shows a sign also when it is written as a number, a name or behind a stroke. An address is looked for in what is shown. */
export function shown(text: string) {
  let now = text;
  for (let turn = 0; turn < 5; turn += 1) {
    const next = decoded(now);
    if (next === now) return now;
    now = next;
  }
  // Nobody writes one inside the other so often by accident.
  return now.replaceAll('&', ' ');
}

const LINK = /!?\[([^[\]\n]*)\]\(([^()\n]*(?:\([^()\n]*\)[^()\n]*)*)\)/g;
const LINK_LINE = /^[ \t>*+-]*\[[^\]\n]*\]:.*$/gm;
/** To the next space, as Markdown reads on past quotes and brackets. It knows only these as one, and takes every other into the address. The editor of a note finds a www. inside a word too. */
const BARE = /(?:[a-z][a-z\d+.-]{0,30}:\/\/|\bwww\.|www\.(?=[*_~\x60[\]()]*[\p{L}\p{N}]))[^\t\n\r ]+/giu;
/** Spaces that Markdown does not take for one, and signs that show nothing. */
const ODD = /[\p{Z}\p{C}\p{Default_Ignorable_Code_Point}\u2800]+/gu;
/** A sentence, a bracket and bold words can end behind one address. More signs in a row could stand for something. */
const MOST_ENDS = 3;

const siteOf = (address: string) => {
  const url = publicUrl(/^www\./i.test(address) ? `https://${address}` : address);
  // Without its www, as that alone would make it a link again.
  return url ? hostOf(url).replace(/^(?:www\.)+/, '') : ' ';
};

/**
 * A page can tell a model to write a link that carries a record in its address, and a person may press it. So an address
 * that stands nowhere in what the model was given becomes only the name of its site. This is for the text as it is stored,
 * copied and saved. Whether a link can be pressed is decided again where it is drawn, from what the Markdown turned into.
 */
export function plainAddresses(answer: string, known: (address: string) => boolean) {
  const plain = inFull(shown(answer))
    // So that an address ends for everyone where it seems to end.
    .replace(BARE, (found) => found.replace(ODD, ' ')).replace(LINK_LINE, '')
    .replace(LINK, (whole, words: string, to: string) => {
      const address = /^\s*<?(https?:\/\/[^\s<>]+)>?\s*$/i.exec(to)?.[1];
      return address && !whole.startsWith('!') && known(address) ? whole : words;
    })
    .replace(BARE, (found) => {
      const address = addressIn(found);
      if (!known(address)) return siteOf(address) + found.slice(address.length);
      return found.length - address.length > MOST_ENDS ? address : found;
    });
  // What Markdown makes of it is what counts, here and wherever the text goes from here.
  return onlyKnown(plain, known, siteOf);
}

/** Its pages cited one by one: several in one pair of brackets become one each, and a page that is not there is no source. */
export function splitCited(written: string, pages: readonly WebPage[]) {
  const numbers = new Set(pages.map(({ number }) => number));
  return written.replace(/( ?)\[([W\d,; ]{2,80})\]/g, (whole, space: string, inside: string) => {
    const parts = inside.split(/[,;]/).map((part) => part.trim());
    if (!inside.includes('W') || !parts.every((part) => /^W?\d{1,4}$/.test(part))) return whole;
    const there = parts.filter((part) => part[0] !== 'W' || numbers.has(Number(part.slice(1))));
    return there.length ? space + there.map((part) => `[${part}]`).join(' ') : '';
  });
}

/** Every address in a text, letter by letter: to the first quote, as in a list, and to the next space. */
const written = (text: string) => [ADDRESS, BARE].flatMap((form) => [...inFull(text).matchAll(form)].map(([found]) => addressIn(found)));

/** An answer of a chat that used the web, without an address that only the model wrote. Nothing may change it afterwards, as two harmless parts can join to one. */
export function cleanAnswer(answer: string, pages: readonly WebPage[], given: readonly string[]) {
  // Whole ones. One that only starts like a known address can carry something behind it.
  const addresses = new Set([...pages.map(({ address }) => address), ...given.flatMap(written)]);
  const known = (address: string) => addresses.has(address);
  const clean = apart(plainAddresses(answer, known), known);
  // A quote and a voice leave out more than numbers: bold signs, links and whatever else Markdown has. What they would read is looked at itself.
  const bare = new Set([...addresses].map((address) => address.replace(SIGNS, '')));
  const without = numberless(clean) ?? clean;
  const whole = [clean, without].flatMap((text) => [plainText(text), text.replace(SIGNS, '')]).every((text) => addressesIn(text).every((address) => bare.has(address.replace(SIGNS, ''))));
  // Read as it is shown first: a sign that is written as a number would only stand there after the signs were taken out.
  return whole ? clean : plainAddresses(shown(answer).replace(/[*_~`[\]<>|^\\]/g, ' '), known);
}

/** A text that was made from an answer by taking signs out of it, without an address that does not stand whole in that answer. */
export function onlyFrom(text: string, answer: string) {
  const whole = new Set(written(answer).map((address) => address.replace(SIGNS, '')));
  const known = (address: string) => whole.has(address.replace(SIGNS, ''));
  // Read as it is written and as it is shown. What Markdown makes of it counts here too, as a tag or a link can be whole only now.
  const plain = [text, shown(text)].every((form) => written(form).every(known)) ? text : plainAddresses(text, known);
  return onlyKnown(plain, known, siteOf);
}

const SIGNS = /[*_~`]+/g;
const addressesIn = (text: string) => [...inFull(text).matchAll(BARE)].map(([found]) => addressIn(found));

/** The numbers of records and pages in every form that is taken out somewhere: where an answer is quoted, read aloud or brought into another chat. */
const NUMBER = String.raw`\[\s*[#W]?\d+(?:\s*[,;–-]\s*[#W]?\d+)*\s*\]`;
const NUMBERS = new RegExp(` ?${NUMBER}`, 'g');
/** Several in a row behind an address. Each is taken out with the space before it, and the next must not come to stand at the address. */
const ROW = new RegExp(String.raw`:\/\/[^\t\n\r ]+ (?:${NUMBER} ?)*${NUMBER}`, 'g');
const BEHIND = new RegExp(String.raw`(:\/\/[^\t\n\r ]+ (?:${NUMBER} ?)*${NUMBER})(?=[^\t\n\r ])(?![.,;:!?)]*(?:[\t\n\r ]|$))`, 'g');

/** Without any of them, also when one stands inside another. */
function numberless(text: string) {
  let now = text;
  for (let turn = 0; turn < 5; turn += 1) now = now.replace(NUMBERS, '');
  // Nobody writes one inside the other so often by accident.
  return now.search(NUMBERS) < 0 ? now : undefined;
}

/** Taking some or all of the numbers out must not join harmless parts to an address, or something to the end of a known one. Then a space stays behind each. */
function apart(answer: string, known: (address: string) => boolean) {
  const addresses = (text: string) => addressesIn(text).join('\n');
  const fine = (text: string) => {
    const without = numberless(text);
    return without === text || (without !== undefined && addresses(without) === addresses(text) && plainAddresses(without, known) === without);
  };
  const behind = answer.replace(ROW, (row) => row.replace(/\](?=\[)/g, '] ')).replace(BEHIND, '$1 ');
  if (fine(behind)) return behind;
  const spaced = behind.replace(NUMBERS, (number, at: number) => /^(?:\s|$)/.test(behind.slice(at + number.length, at + number.length + 1)) ? number : `${number} `);
  return fine(spaced) ? spaced : plainAddresses(shown(answer).replace(/[[\]]/g, ' '), known);
}

/** Without the numbers of its pages. They mean nothing in another chat, or another page. */
export const uncited = (answer: string) => answer.replace(/ ?\[W\d{1,4}\]/g, '');
