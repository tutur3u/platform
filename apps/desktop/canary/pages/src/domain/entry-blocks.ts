/** The blocks an entry's text can hold, each a fenced part of Markdown that starts with its name. */
export const BLOCK_KINDS = ['timeline', 'chart', 'callout', 'facts', 'progress', 'links', 'file', 'section', 'records', 'number', 'upcoming'] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];
export const isBlockKind = (name: string): name is BlockKind => (BLOCK_KINDS as readonly string[]).includes(name);

/** The line of a live block that names its collection, such as `From: Books (id)`, up to the id and after it. */
const FROM = /^([ \t]*(?:`{3,}|~{3,})[ \t]*(?:records|number|upcoming)\b.*\n(?:(?![ \t]*(?:`{3,}|~{3,})|From:).*\n)*From:.*\()([\w-]{1,80})(?=\)[ \t]*\r?$)/gm;
/** Points the live blocks of a text at the ids their collections have now. The others stay as they are. */
export const pointBlocks = (text: string, ids: ReadonlyMap<string, string>) =>
  text.replace(FROM, (whole, before: string, id: string) => ids.has(id) ? before + ids.get(id) : whole);
