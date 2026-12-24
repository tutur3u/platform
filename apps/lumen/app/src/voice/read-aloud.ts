import type { LANGUAGE_CODES } from './types';

export type ReadingLanguage = keyof typeof LANGUAGE_CODES;
export interface ReadingVoice { name: string; language: ReadingLanguage }
/** The most text in one request: about a minute of speech. */
export const READ_MAX = 900;
/** What `GET /api/voice/read` answers. Only a Mac has voices here. */
export interface ReadingSupport { supported: boolean }

/** macOS writes `Eddy (English (UK))` where a name exists for several regions. Only the region tells them apart. */
export const voiceLabel = (name: string) => name.replace(/ \([^()]+ \(([^()]+)\)\)$/, ', $1');

const VIETNAMESE = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/giu;

/** Vietnamese when enough letters are ones that English never uses. A name or two is not enough. */
export function readingLanguage(text: string): ReadingLanguage {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  return (text.normalize('NFC').match(VIETNAMESE)?.length ?? 0) > letters * 0.04 ? 'vi' : 'en';
}

/** An answer as a person would read it: no code, link addresses, citation numbers or table lines. */
export function speakable(markdown: string): string[] {
  const text = markdown
    .replace(/^ {0,3}(```|~~~)[\s\S]*?(?:^ {0,3}\1[^\n]*$|$(?![\s\S]))/gm, '\n\n')
    // A picture written into the text is a long code, not words.
    .replace(/\bdata:[\w.+-]+\/[\w.+-]+[;,][^\s)"'<>]*/gi, '')
    // Every search has an end: an answer can hold any text, and this runs while the page waits.
    .replace(/!?\[([^\]]{0,500})\]\([^)]{0,2000}\)/g, '$1')
    .replace(/ ?\[W?\d+(?:\s*,\s*W?\d+)*\]/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^[ \t:|-]+$/gm, (line) => line.includes('---') ? '' : line)
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d+[.)])[ \t]+/gm, '')
    .replace(/\|/g, ', ')
    .replace(/[*_`~]+/g, '')
    // `say` takes [[…]] for commands.
    .replace(/\[\[|\]\]/g, ' ')
    .replace(/ {2,}/g, ' ');
  return text.split(/\n\s*\n/).flatMap((block) => {
    const parts: string[] = [];
    // A line without an ending is a heading or a list item: pause after it.
    let rest = block.split('\n').map((line) => line.trim()).filter((line) => /[\p{L}\p{N}]/u.test(line)).map((line) => /[.!?:;,…]$/.test(line) ? line : `${line}.`).join(' ');
    while (rest.length > READ_MAX) {
      const head = rest.slice(0, READ_MAX);
      const sentence = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? ')) + 1;
      const cut = sentence > 0 ? sentence : head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : READ_MAX;
      parts.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    return rest ? [...parts, rest] : parts;
  });
}
