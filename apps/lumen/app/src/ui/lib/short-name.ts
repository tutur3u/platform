const LONGEST = 26;
const END = 10;
/** Firefox has it since 125 (2024). Made while the page starts, so without this question an older one shows nothing at all. */
const letters = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined;

/** A long name in two parts, of which the first may be cut. A letter with its marks, or an emoji, stays whole. */
export function nameParts(title: string): [string] | [string, string] {
  // So short in units is as short in letters.
  if (title.length <= LONGEST) return [title];
  const all = letters ? Array.from(letters.segment(title), ({ segment }) => segment) : Array.from(title);
  return all.length <= LONGEST ? [title] : [all.slice(0, -END).join(''), all.slice(-END).join('')];
}
