import { withAbout } from './file-about';
import { openDocument, OpenText, TOO_LONG } from './open-document';
import type { Parts } from './slides-parse';
import { everyTag, tagsIn } from './xml-tree';

/** The words of an OpenDocument text: headings, paragraphs, lists, tables, links, notes, comments and what stands above and below its pages. */
export function parseOdt(parts: Parts) {
  const document = openDocument(parts, 'text');
  const reader = new OpenText(document);
  const blocks = reader.blocks(document.body);
  const edges = new Set<string>();
  if (document.cut) reader.miss(TOO_LONG);
  for (const root of document.styles) {
    reader.from(root);
    for (const edge of [...everyTag(root, 'master-page')].flatMap((page) => tagsIn(page))) {
      // The number of a page says nothing about the document.
      const label = edge.name.startsWith('header') ? 'Page header' : edge.name.startsWith('footer') ? 'Page footer' : '';
      const text = label && reader.blocks(edge).join(' ').replace(/\s+/g, ' ').trim();
      if (text && /\p{L}{3}/u.test(text)) edges.add(`${label}: ${text}`);
    }
  }
  // A person who opens a document without words sees none, whatever stands at the edge of its page.
  return withAbout([...document.about, ...reader.about], blocks.length ? [...blocks, ...edges].join('\n\n') : '');
}
