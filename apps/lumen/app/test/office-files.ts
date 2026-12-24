/** A zip of stored entries. `count` is what the end record claims. */
export function zip(files: Record<string, string | Uint8Array>, count = Object.keys(files).length) {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = Buffer.from(path), body = Buffer.from(text as string);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(Bun.hash.crc32(body), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(Bun.hash.crc32(body), 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    parts.push(local, name, body);
    directory.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const list = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, list, end]);
}

const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const office = 'http://schemas.openxmlformats.org';
/** A workbook whose only rule covers `range`, with one cell or with these `rows`. */
export const workbook = (range: string, row = 1, names = '', rows = `<row r="${row}"><c r="A${row}"><v>7</v></c></row>`, more: Record<string, string> = {}) => zip({
  '[Content_Types].xml': `${xml}<Types xmlns="${office}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
  '_rels/.rels': `${xml}<Relationships xmlns="${office}/package/2006/relationships"><Relationship Id="rId1" Type="${office}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  'xl/workbook.xml': `${xml}<workbook xmlns="${office}/spreadsheetml/2006/main" xmlns:r="${office}/officeDocument/2006/relationships"><sheets><sheet name="Costs" sheetId="1" r:id="rId1"/></sheets>${names}</workbook>`,
  'xl/_rels/workbook.xml.rels': `${xml}<Relationships xmlns="${office}/package/2006/relationships"><Relationship Id="rId1" Type="${office}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
  'xl/worksheets/sheet1.xml': `${xml}<worksheet xmlns="${office}/spreadsheetml/2006/main"><sheetData>${rows}</sheetData><dataValidations count="1"><dataValidation type="whole" allowBlank="1" sqref="${range}"><formula1>1</formula1><formula2>9</formula2></dataValidation></dataValidations></worksheet>`,
  ...more,
});
/** One cell for each [value, how it is written, formula], in the row it gets. One of Excel's own formats is only a number. Days count from 1900, or from 1904. */
export function datedWorkbook(cells: [value: string | number, format: string | number, formula?: string][], from1904 = '') {
  const formats = [...new Set(cells.map(([, format]) => format))];
  const id = (format: string | number, at: number) => typeof format === 'number' ? format : 164 + at;
  const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const styles = `${xml}<styleSheet xmlns="${office}/spreadsheetml/2006/main"><numFmts count="${formats.length}">${formats.map((format, at) => typeof format === 'number' ? '' : `<numFmt numFmtId="${id(format, at)}" formatCode="${escaped(format)}"/>`).join('')}</numFmts><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="${formats.length + 1}"><xf numFmtId="0"/>${formats.map((format, at) => `<xf numFmtId="${id(format, at)}" applyNumberFormat="1"/>`).join('')}</cellXfs></styleSheet>`;
  const rows = cells.map(([value, format, formula], at) => `<row r="${at + 1}"><c r="A${at + 1}" s="${formats.indexOf(format) + 1}"${typeof value === 'string' ? ' t="d"' : ''}>${formula ? `<f>${formula}</f>` : ''}<v>${value}</v></c></row>`).join('');
  return workbook('A1', 1, from1904 && `<workbookPr date1904="${from1904}"/>`, rows, { 'xl/styles.xml': styles });
}

/** A Word file with `body`, and whatever else its parts are. `links` are [id, type, target, outside]. */
export const wordFile = (body: string, links: [id: string, type: string, target: string, outside?: boolean][] = [], more: Record<string, string | Uint8Array> = {}) => zip({
  '[Content_Types].xml': `${xml}<Types xmlns="${office}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  '_rels/.rels': `${xml}<Relationships xmlns="${office}/package/2006/relationships"><Relationship Id="rId1" Type="${office}/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
  'word/document.xml': `${xml}<w:document xmlns:w="${office}/wordprocessingml/2006/main" xmlns:r="${office}/officeDocument/2006/relationships" xmlns:a="${office}/drawingml/2006/main" xmlns:pic="${office}/drawingml/2006/picture" xmlns:wp="${office}/drawingml/2006/wordprocessingDrawing"><w:body>${body}</w:body></w:document>`,
  'word/_rels/document.xml.rels': `${xml}<Relationships xmlns="${office}/package/2006/relationships">${links.map(([id, type, target, outside]) => `<Relationship Id="${id}" Type="${office}/officeDocument/2006/relationships/${type}" Target="${target}"${outside ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`,
  'word/styles.xml': `${xml}<w:styles xmlns:w="${office}/wordprocessingml/2006/main">${[1, 2, 3].map((n) => `<w:style w:type="paragraph" w:styleId="H${n}"><w:name w:val="heading ${n}"/></w:style>`).join('')}</w:styles>`,
  'word/numbering.xml': `${xml}<w:numbering xmlns:w="${office}/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="o"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
  ...more,
});
/** A paragraph. `look` goes to its words and `kind` to itself. */
export const says = (text: string, kind = '', look = '') => `<w:p>${kind && `<w:pPr>${kind}</w:pPr>`}<w:r>${look && `<w:rPr>${look}</w:rPr>`}<w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
export const heading = (text: string, level = 1) => says(text, `<w:pStyle w:val="H${level}"/>`);
export const item = (text: string, depth = 0) => says(text, `<w:numPr><w:ilvl w:val="${depth}"/><w:numId w:val="1"/></w:numPr>`);
export const row = (cells: string[], head = false) => `<w:tr>${head ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${cells.map((cell) => `<w:tc>${cell.startsWith('<') ? cell : says(cell)}</w:tc>`).join('')}</w:tr>`;
/** `from` is "embed" for one in the file and "link" for an address. */
export const drawing = (id: string, from: 'embed' | 'link' = 'embed', alt = '') => `<w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="x" descr="${alt}"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:${from}="${id}"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
