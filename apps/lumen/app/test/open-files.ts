import { zip } from './office-files';

const xml = '<?xml version="1.0" encoding="UTF-8"?>';
const oasis = 'urn:oasis:names:tc:opendocument:xmlns';
const names = `xmlns:office="${oasis}:office:1.0" xmlns:text="${oasis}:text:1.0" xmlns:table="${oasis}:table:1.0" xmlns:draw="${oasis}:drawing:1.0" xmlns:presentation="${oasis}:presentation:1.0" xmlns:style="${oasis}:style:1.0" xmlns:meta="${oasis}:meta:1.0" xmlns:svg="${oasis}:svg-compatible:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.3"`;

interface More { meta?: string; automatic?: string; styles?: string; doctype?: string; parts?: Record<string, string | Buffer> }
/** The parts of an OpenDocument file. `body` is what stands in its text, spreadsheet or presentation. */
export const openParts = (kind: 'text' | 'spreadsheet' | 'presentation', body: string, { meta = '', automatic = '', styles = '', doctype = '', parts = {} }: More = {}): Record<string, string | Buffer> => ({
  mimetype: `application/vnd.oasis.opendocument.${kind}`,
  'META-INF/manifest.xml': `${xml}<manifest:manifest xmlns:manifest="${oasis}:manifest:1.0"><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>`,
  'meta.xml': `${xml}<office:document-meta ${names}><office:meta>${meta}</office:meta></office:document-meta>`,
  'styles.xml': `${xml}<office:document-styles ${names}>${styles}</office:document-styles>`,
  'content.xml': `${xml}${doctype}<office:document-content ${names}><office:scripts/><office:automatic-styles>${automatic}</office:automatic-styles><office:body><office:${kind}>${body}</office:${kind}></office:body></office:document-content>`,
  ...parts,
});
export const openFile = (...input: Parameters<typeof openParts>) => zip(openParts(...input));
export const cell = (inside: string, more = '') => `<table:table-cell ${more}>${inside && `<text:p>${inside}</text:p>`}</table:table-cell>`;
export const row = (...cells: string[]) => `<table:table-row>${cells.map((item) => item.startsWith('<table:') ? item : cell(item)).join('')}</table:table-row>`;
