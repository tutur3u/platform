import PostalMime from 'postal-mime';
import { CfbFile } from '../containers/cfb';
import { safeMemberName } from '../containers/zip';
import {
  IngestLimitError,
  PageBuilder,
  type ChildFile,
  type Reader,
  type ReaderContext,
} from '../types';
import { decodeText } from './text';

interface MailParts {
  headers: [string, string][];
  body: string;
  attachments: ChildFile[];
}

/** Strips markup from an HTML-only body; good enough for retrieval, never rendered. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

function attachmentName(
  raw: string | null | undefined,
  index: number,
  prefix: string
): ChildFile['name'] {
  const fallback = `attachment-${index + 1}`;
  return `${prefix}${safeMemberName(raw || fallback).name || fallback}`;
}

function address(
  value: { name?: string; address?: string } | undefined
): string {
  if (!value) return '';
  return value.name && value.address
    ? `${value.name} <${value.address}>`
    : (value.address ?? value.name ?? '');
}

async function parseMime(
  bytes: Uint8Array,
  prefix: string
): Promise<MailParts> {
  const email = await PostalMime.parse(bytes, {
    attachmentEncoding: 'arraybuffer',
    forceRfc822Attachments: true,
    maxNestingDepth: 16,
  });
  const headers: [string, string][] = [];
  if (email.from)
    headers.push([
      'From',
      address(email.from as { name?: string; address?: string }),
    ]);
  if (email.to?.length)
    headers.push([
      'To',
      email.to
        .map((entry) => address(entry as { name?: string; address?: string }))
        .join(', '),
    ]);
  if (email.cc?.length)
    headers.push([
      'Cc',
      email.cc
        .map((entry) => address(entry as { name?: string; address?: string }))
        .join(', '),
    ]);
  if (email.subject) headers.push(['Subject', email.subject]);
  if (email.date) headers.push(['Date', email.date]);
  const attachments = email.attachments.map((attachment, index): ChildFile => {
    const content = attachment.content;
    const data =
      typeof content === 'string'
        ? new TextEncoder().encode(content)
        : new Uint8Array(content);
    const name =
      attachment.filename ??
      (attachment.mimeType === 'message/rfc822'
        ? `message-${index + 1}.eml`
        : null);
    const safe = safeMemberName(name || `attachment-${index + 1}`);
    return {
      name: attachmentName(name, index, prefix),
      bytes: data,
      mediaType: attachment.mimeType,
      ...(safe.unsafe ? { unsafeName: name ?? '' } : {}),
    };
  });
  return {
    headers,
    body: email.text ?? (email.html ? htmlToText(email.html) : ''),
    attachments,
  };
}

function writeMessage(
  builder: PageBuilder,
  parts: MailParts,
  meta: Record<string, number> = {}
): boolean {
  if (!builder.startPage('email')) return false;
  for (const [key, value] of parts.headers)
    builder.add(`${key}: ${value}`, 'header', { meta });
  builder.add('', 'line');
  for (const line of parts.body.replace(/\r\n?/g, '\n').split('\n'))
    if (!builder.add(line, 'line', { meta })) break;
  if (parts.attachments.length > 0) {
    builder.add(
      `Attachments: ${parts.attachments.map((child) => child.name).join(', ')}`,
      'header',
      { meta }
    );
  }
  return true;
}

/** RFC 822 message: headers and body on one page; attachments and forwarded messages become child files. */
export const readEml: Reader = async (bytes, context) => {
  const parts = await parseMime(bytes, '');
  const builder = new PageBuilder(context.fileId, context.limits);
  writeMessage(builder, parts);
  return builder.finish(parts.attachments);
};

/** Splits an mbox on "From " separators and unescapes mboxrd quoting. */
export function splitMbox(text: string, maxMessages: number): string[] {
  const messages: string[] = [];
  let current: string[] | null = null;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] as string;
    if (/^From \S/.test(line) && (index === 0 || lines[index - 1] === '')) {
      if (current) messages.push(current.join('\n'));
      if (messages.length >= maxMessages)
        throw new IngestLimitError('maxMessages');
      current = [];
      continue;
    }
    current?.push(line.replace(/^>(>*From )/, '$1'));
  }
  if (current) messages.push(current.join('\n'));
  return messages;
}

/** Mailbox: one page per message; each message's attachments are children under `message-N/`. */
export const readMbox: Reader = async (bytes, context) => {
  const messages = splitMbox(
    decodeText(bytes).text,
    context.limits.maxMessages
  );
  const builder = new PageBuilder(context.fileId, context.limits);
  const children: ChildFile[] = [];
  for (const [index, message] of messages.entries()) {
    const parts = await parseMime(
      new TextEncoder().encode(message),
      `message-${index + 1}/`
    );
    if (!writeMessage(builder, parts, { message: index + 1 })) break;
    children.push(...parts.attachments);
  }
  return builder.finish(children);
};

const msgProps = {
  subject: '0037',
  senderName: '0C1A',
  senderEmail: '0C1F',
  displayTo: '0E04',
  displayCc: '0E03',
  body: '1000',
  html: '1013',
};

function msgString(
  file: CfbFile,
  prefix: string,
  property: string
): string | undefined {
  const unicode = file.read(`${prefix}__substg1.0_${property}001F`);
  if (unicode)
    return new TextDecoder('utf-16le').decode(unicode).replace(/\u0000+$/, '');
  const ansi = file.read(`${prefix}__substg1.0_${property}001E`);
  if (ansi) return decodeText(ansi).text.replace(/\u0000+$/, '');
  return undefined;
}

/** Outlook .msg (CFB): subject, people, plain or HTML body, and attachment payloads as children. */
export const readMsg: Reader = async (bytes, context: ReaderContext) => {
  const file = new CfbFile(bytes, context.limits.maxEntryBytes);
  const headers: [string, string][] = [];
  const sender = [
    msgString(file, '', msgProps.senderName),
    msgString(file, '', msgProps.senderEmail),
  ]
    .filter(Boolean)
    .join(' ');
  if (sender) headers.push(['From', sender]);
  const to = msgString(file, '', msgProps.displayTo);
  if (to) headers.push(['To', to]);
  const cc = msgString(file, '', msgProps.displayCc);
  if (cc) headers.push(['Cc', cc]);
  const subject = msgString(file, '', msgProps.subject);
  if (subject) headers.push(['Subject', subject]);
  let body = msgString(file, '', msgProps.body) ?? '';
  if (!body) {
    const html = file.read(`__substg1.0_${msgProps.html}0102`);
    if (html) body = htmlToText(decodeText(html).text);
  }
  const attachments: ChildFile[] = [];
  const storages = file.entries.filter(
    (entry) =>
      entry.type === 'storage' && /^__attach_version1\.0_#/.test(entry.path)
  );
  for (const [index, storage] of storages.entries()) {
    const prefix = `${storage.path}/`;
    const data = file.read(`${prefix}__substg1.0_37010102`);
    if (!data) continue;
    const raw =
      msgString(file, prefix, '3707') ?? msgString(file, prefix, '3704');
    const safe = safeMemberName(raw || `attachment-${index + 1}`);
    attachments.push({
      name: attachmentName(raw, index, ''),
      bytes: data,
      mediaType: msgString(file, prefix, '370E'),
      ...(safe.unsafe ? { unsafeName: raw ?? '' } : {}),
    });
  }
  const builder = new PageBuilder(context.fileId, context.limits);
  writeMessage(builder, { headers, body, attachments });
  return builder.finish(attachments);
};
