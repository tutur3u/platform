/** `[[Title]]` or `[[Title|shown text]]`: a link to the record with that title. */
const WIKILINK = /\[\[([^[\]\n|]{1,200})(?:\|[^[\]\n]{0,200})?\]\]/g;

/** The distinct link targets written in a text, in order of first appearance. */
export function parseWikilinks(text: string): string[] {
  const labels: string[] = [];
  for (const match of text.matchAll(WIKILINK)) {
    const label = match[1]?.trim();
    if (label && !labels.some((item) => item.toLowerCase() === label.toLowerCase())) labels.push(label);
    if (labels.length >= 100) break;
  }
  return labels;
}
