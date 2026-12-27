const LONGEST = 26;
const END = 10;
const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** A long name in two parts, of which the first may be cut. A letter with its marks, or an emoji, stays whole. */
export function nameParts(title: string): [string] | [string, string] {
  // So short in units is as short in letters.
  if (title.length <= LONGEST) return [title];
  const all = Array.from(letters.segment(title), ({ segment }) => segment);
  return all.length <= LONGEST ? [title] : [all.slice(0, -END).join(''), all.slice(-END).join('')];
}
