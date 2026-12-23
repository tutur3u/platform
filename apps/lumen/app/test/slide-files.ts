import { deflateRawSync } from 'node:zlib';
import { zip } from './office-files';

const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const office = 'http://schemas.openxmlformats.org';
const names = `xmlns:p="${office}/presentationml/2006/main" xmlns:a="${office}/drawingml/2006/main" xmlns:r="${office}/officeDocument/2006/relationships"`;
/** [id, last part of the type, target, more]. */
export type Link = [string, string, string, string?];
export const links = (...items: Link[]) => `${xml}<Relationships xmlns="${office}/package/2006/relationships">${items.map(([id, type, target, more = '']) =>
  `<Relationship Id="${id}" Type="${office}/officeDocument/2006/relationships/${type}" Target="${target}" ${more}/>`).join('')}</Relationships>`;
export const paragraph = (text: string, look = '') => `<a:p>${look}<a:r><a:rPr lang="en"/><a:t>${text}</a:t></a:r></a:p>`;
export const shape = (text: string, place = '') => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Box"/><p:cNvSpPr/><p:nvPr>${place && `<p:ph type="${place}"/>`}</p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/>${text.startsWith('<') ? text : paragraph(text)}</p:txBody></p:sp>`;
export const frame = (inside: string) => `<p:graphicFrame><p:nvGraphicFramePr/><a:graphic><a:graphicData>${inside}</a:graphicData></a:graphic></p:graphicFrame>`;
export const tableOf = (...rows: string[][]) => frame(`<a:tbl><a:tblPr/>${rows.map((row) => `<a:tr h="1">${row.map((cell) => `<a:tc><a:txBody>${paragraph(cell)}</a:txBody></a:tc>`).join('')}</a:tr>`).join('')}</a:tbl>`);
export const slide = (shapes: string, more = '', root = 'sld') => `${xml}<p:${root} ${names} ${more}><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/>${shapes}</p:spTree></p:cSld></p:${root}>`;

/** A presentation. `order` names the slides as they are shown; their files are numbered as they were made. */
export const deckParts = (slides: string[], order = slides.map((_, at) => at + 1), more: Record<string, string | Buffer> = {}): Record<string, string | Buffer> => ({
  '[Content_Types].xml': `${xml}<Types xmlns="${office}/package/2006/content-types"/>`,
  '_rels/.rels': links(['rId1', 'officeDocument', 'ppt/presentation.xml']),
  'ppt/presentation.xml': `${xml}<p:presentation ${names}><p:sldIdLst>${order.map((at, index) => `<p:sldId id="${256 + index}" r:id="rId${at}"/>`).join('')}</p:sldIdLst></p:presentation>`,
  'ppt/_rels/presentation.xml.rels': links(...slides.map((_, at): Link => [`rId${at + 1}`, 'slide', `slides/slide${at + 1}.xml`])),
  ...Object.fromEntries(slides.map((text, at) => [`ppt/slides/slide${at + 1}.xml`, text])),
  ...more,
});
export const deck = (...parts: Parameters<typeof deckParts>) => zip(deckParts(...parts));

/** The same zip with its last part packed. `claimed` is the size the zip says it has when it is unpacked. */
export function packedLast(parts: Record<string, string | Buffer>, claimed?: number) {
  const [name, body] = Object.entries(parts).at(-1)!;
  const bytes = zip({ ...parts, [name]: deflateRawSync(body) });
  const central = bytes.length - 22 - 46 - Buffer.byteLength(name);
  for (const at of [central + 10, bytes.readUInt32LE(central + 42) + 8]) bytes.writeUInt16LE(8, at);
  bytes.writeUInt32LE(claimed ?? Buffer.byteLength(body), central + 24);
  return bytes;
}
