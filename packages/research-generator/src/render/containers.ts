import { zipSync, type Zippable } from 'fflate';

const encoder = new TextEncoder();

export function utf8(text: string): Uint8Array {
  return encoder.encode(text);
}

const alphabet =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function base64(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index] as number;
    const b = bytes[index + 1];
    const c = bytes[index + 2];
    out += alphabet[a >> 2];
    out += alphabet[((a & 3) << 4) | ((b ?? 0) >> 4)];
    out += b === undefined ? '=' : alphabet[((b & 15) << 2) | ((c ?? 0) >> 6)];
    out += c === undefined ? '=' : alphabet[c & 63];
  }
  return out;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Local-time constructor keeps DOS timestamps identical in every time zone. */
const fixedTime = new Date(2026, 0, 1, 0, 0, 0);

export function zip(entries: Readonly<Record<string, Uint8Array>>): Uint8Array {
  const files: Zippable = {};
  for (const [path, bytes] of Object.entries(entries))
    files[path] = [bytes, { mtime: fixedTime, level: 6 }];
  return zipSync(files, { mtime: fixedTime });
}

export interface MailAttachment {
  filename: string;
  mediaType: string;
  bytes: Uint8Array;
}

export interface MailMessage {
  from: string;
  to: string;
  subject: string;
  date: string;
  messageId: string;
  body: string;
  attachments: readonly MailAttachment[];
}

function encodedWord(text: string): string {
  return /^[\x20-\x7e]*$/.test(text)
    ? text
    : `=?UTF-8?B?${base64(utf8(text))}?=`;
}

function wrapBase64(text: string): string {
  return text.replace(/.{1,76}/g, '$&\r\n');
}

/** Renders an RFC 5322 message; attachments are base64 MIME parts. */
export function renderEml(message: MailMessage): string {
  const boundary = `=_lumen_${message.messageId.replace(/[^a-z0-9]/gi, '')}`;
  const headers = [
    `From: ${message.from}`,
    `To: ${message.to}`,
    `Subject: ${encodedWord(message.subject)}`,
    `Date: ${message.date}`,
    `Message-ID: <${message.messageId}>`,
    'MIME-Version: 1.0',
  ];
  const textPart = [
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(base64(utf8(message.body))),
  ];
  if (message.attachments.length === 0)
    return [...headers, ...textPart].join('\r\n');
  const parts = [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    'This is a multi-part message in MIME format.',
    `--${boundary}`,
    ...textPart,
  ];
  for (const attachment of message.attachments) {
    parts.push(
      `--${boundary}`,
      `Content-Type: ${attachment.mediaType}; name="${attachment.filename}"`,
      `Content-Disposition: attachment; filename="${attachment.filename}"`,
      'Content-Transfer-Encoding: base64',
      '',
      wrapBase64(base64(attachment.bytes))
    );
  }
  parts.push(`--${boundary}--`, '');
  return parts.join('\r\n');
}

/** Joins messages into an mboxrd mailbox, escaping body lines that start with "From ". */
export function renderMbox(messages: readonly MailMessage[]): string {
  return messages
    .map((message) => {
      const body = renderEml(message).replace(/^(>*From )/gm, '>$1');
      return `From lumen@example.invalid Thu Jan  1 00:00:00 2026\n${body.replace(/\r\n/g, '\n')}\n`;
    })
    .join('\n');
}

const contentTypes = (overrides: string) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides}</Types>`;
const rootRels = (target: string) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="${target}"/></Relationships>`;

export function renderDocx(paragraphs: readonly string[]): Uint8Array {
  const body = paragraphs
    .map(
      (text) =>
        `<w:p><w:r><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`
    )
    .join('');
  return zip({
    '[Content_Types].xml': utf8(
      contentTypes(
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
      )
    ),
    '_rels/.rels': utf8(rootRels('word/document.xml')),
    'word/document.xml': utf8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`
    ),
  });
}

function columnName(index: number): string {
  let name = '';
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) {
    name = String.fromCharCode(65 + ((value - 1) % 26)) + name;
  }
  return name;
}

export function renderXlsx(
  sheetName: string,
  rows: readonly (readonly (string | number)[])[]
): Uint8Array {
  const sheetRows = rows
    .map((row, rowIndex) => {
      const cells = row
        .map((value, columnIndex) => {
          const ref = `${columnName(columnIndex)}${rowIndex + 1}`;
          return typeof value === 'number'
            ? `<c r="${ref}"><v>${value}</v></c>`
            : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowIndex + 1}">${cells}</row>`;
    })
    .join('');
  return zip({
    '[Content_Types].xml': utf8(
      contentTypes(
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      )
    ),
    '_rels/.rels': utf8(rootRels('xl/workbook.xml')),
    'xl/workbook.xml': utf8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`
    ),
    'xl/_rels/workbook.xml.rels': utf8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'
    ),
    'xl/worksheets/sheet1.xml': utf8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`
    ),
  });
}

export function renderCsv(
  rows: readonly (readonly (string | number)[])[],
  delimiter = ','
): string {
  return rows
    .map((row) =>
      row
        .map((value) => {
          const text = String(value);
          return /["\n\r]/.test(text) || text.includes(delimiter)
            ? `"${text.replace(/"/g, '""')}"`
            : text;
        })
        .join(delimiter)
    )
    .join('\r\n');
}
