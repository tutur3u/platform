import type { Random } from '../random';
import type { MentionChannel, TruthEntity, TruthFact } from '../truth';
import {
  base64,
  renderCsv,
  renderDocx,
  renderEml,
  renderMbox,
  renderXlsx,
  utf8,
  zip,
  type MailMessage,
} from './containers';
import { filler, foldForScan, renderFact, type Language } from './language';
import { writePdf, wrap, type PdfPage } from './pdf';
import { addNoise, drawText, encodePng, rotate } from './raster';

export interface RenderedMention {
  factId: string;
  /** Path relative to the rendered file; empty for the file itself, else the member or attachment name. */
  member: string;
  page: number;
  channel: MentionChannel;
  language: Language;
  evidence: string[];
}

export interface RenderedImage {
  member: string;
  page: number;
  rotation: number;
  lines: string[];
  bytes: Uint8Array;
}

export interface RenderedMember {
  name: string;
  mediaType: string;
  bytes: Uint8Array;
}

export interface RenderedFile {
  name: string;
  mediaType: string;
  format: string;
  bytes: Uint8Array;
  mentions: RenderedMention[];
  images: RenderedImage[];
  /** Attachments and archive members, for truth bookkeeping. */
  members: RenderedMember[];
  noise: string[];
}

export interface CaseContext {
  caseId: string;
  random: Random;
  facts: readonly TruthFact[];
  entities: ReadonlyMap<string, TruthEntity>;
}

function pickLanguage(random: Random, mode: Language | 'mixed'): Language {
  return mode === 'mixed' ? (random.chance(0.5) ? 'en' : 'vi') : mode;
}

function factsOf(context: CaseContext, ...kinds: string[]): TruthFact[] {
  return context.facts.filter((fact) => kinds.includes(fact.kind));
}

/** Memo: officers and the filed report, as a text-layer PDF or a DOCX, with boilerplate. */
export function renderMemo(context: CaseContext): RenderedFile {
  const { random } = context;
  const mode = random.pick<Language | 'mixed'>(['en', 'vi', 'mixed']);
  const asPdf = random.chance(0.6);
  const mentions: RenderedMention[] = [];
  const pages: string[][] = [
    [mode === 'vi' ? 'BIÊN BẢN TUÂN THỦ' : 'COMPLIANCE MEMO', ''],
  ];
  for (const fact of factsOf(
    context,
    'officer_of',
    'director_of',
    'filed_report'
  )) {
    const language = pickLanguage(random, mode);
    if (asPdf && fact.kind === 'filed_report' && random.chance(0.5))
      pages.push([]);
    const sentence = renderFact(random, fact, context.entities, language);
    const page = pages[pages.length - 1] as string[];
    if (random.chance(0.6)) page.push(filler(random, language));
    page.push(...(asPdf ? wrap(sentence.text) : [sentence.text]));
    mentions.push({
      factId: fact.id,
      member: '',
      page: asPdf ? pages.length : 1,
      channel: 'text-layer',
      language,
      evidence: sentence.evidence,
    });
  }
  if (asPdf) {
    return {
      name: 'memo.pdf',
      mediaType: 'application/pdf',
      format: 'pdf-text',
      bytes: writePdf(pages.map((lines) => ({ kind: 'text', lines }))),
      mentions,
      images: [],
      members: [],
      noise: [
        'boilerplate',
        mode === 'mixed' ? 'mixed-language' : `language-${mode}`,
      ],
    };
  }
  return {
    name: 'memo.docx',
    mediaType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    format: 'docx',
    bytes: renderDocx(pages.flat()),
    mentions,
    images: [],
    members: [],
    noise: [
      'boilerplate',
      mode === 'mixed' ? 'mixed-language' : `language-${mode}`,
    ],
  };
}

/** Ledger: outgoing transfers as a spreadsheet or a CSV with a random delimiter. */
export function renderLedger(context: CaseContext): RenderedFile {
  const { random, entities } = context;
  const asXlsx = random.chance(0.5);
  const vi = random.chance(0.4);
  const header = vi
    ? ['Ngày', 'Tài khoản', 'Bên nhận', 'Số tiền', 'Tiền tệ', 'Mã GD']
    : ['Date', 'Account', 'Counterparty', 'Amount', 'Currency', 'Reference'];
  const rows: (string | number)[][] = [header];
  const mentions: RenderedMention[] = [];
  for (const fact of factsOf(context, 'transfer')) {
    const [account, counterparty, transfer] = fact.entityIds.map(
      (id) => entities.get(id)?.name ?? ''
    );
    const amount = Number(fact.values.amount);
    const amountCell: string | number = asXlsx ? amount : String(amount);
    rows.push([
      String(fact.values.date),
      account ?? '',
      counterparty ?? '',
      amountCell,
      String(fact.values.currency),
      transfer ?? '',
    ]);
    mentions.push({
      factId: fact.id,
      member: '',
      page: 1,
      channel: 'table',
      language: vi ? 'vi' : 'en',
      evidence: [
        account ?? '',
        counterparty ?? '',
        transfer ?? '',
        String(amount),
      ],
    });
  }
  if (asXlsx) {
    return {
      name: 'ledger.xlsx',
      mediaType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      format: 'xlsx',
      bytes: renderXlsx(vi ? 'Sổ cái' : 'Ledger', rows),
      mentions,
      images: [],
      members: [],
      noise: ['table'],
    };
  }
  const delimiter = random.pick([',', ';']);
  return {
    name: 'ledger.csv',
    mediaType: 'text/csv',
    format: 'csv',
    bytes: utf8(renderCsv(rows, delimiter)),
    mentions,
    images: [],
    members: [],
    noise: [
      'table',
      delimiter === ';' ? 'semicolon-delimiter' : 'comma-delimiter',
    ],
  };
}

function scanLines(context: CaseContext, fact: TruthFact): string[] {
  const names = fact.entityIds.map((id) =>
    foldForScan(context.entities.get(id)?.name ?? '')
  );
  if (fact.kind === 'holds_account') {
    return [
      'ACCOUNT OPENING FORM',
      `HOLDER: ${names[0]}`,
      `ACCOUNT NO: ${names[1]}`,
      `BANK: ${names[2]}`,
      `OPENED: ${String(fact.values.opened)}`,
    ];
  }
  return [
    'SUSPICIOUS TRANSACTION REPORT',
    `FILED BY: ${names[0]}`,
    `REPORT NO: ${names[1]}`,
    `RULE: ${names[2]}`,
    `DATE: ${String(fact.values.filed)}`,
  ];
}

function scan(context: CaseContext, fact: TruthFact, member: string) {
  const { random } = context;
  const lines = scanLines(context, fact);
  const quarterTurns = random.chance(0.5) ? 0 : random.int(1, 3);
  const skew = random.int(-3, 3);
  const image = addNoise(
    random,
    rotate(drawText(lines), quarterTurns, skew),
    random.int(1, 8) / 1000
  );
  const mention: RenderedMention = {
    factId: fact.id,
    member,
    page: 1,
    channel: 'ocr',
    language: 'en',
    evidence: lines.slice(1).map((line) => line.slice(line.indexOf(':') + 2)),
  };
  return { image, lines, rotation: quarterTurns * 90 + skew, mention };
}

/** Scan: the account opening form as a rotated, noisy PNG or a scanned PDF with no text layer. */
export function renderScan(context: CaseContext): RenderedFile {
  const fact = factsOf(context, 'holds_account')[0] as TruthFact;
  const asPdf = context.random.chance(0.4);
  const { image, lines, rotation, mention } = scan(context, fact, '');
  const png = encodePng(image);
  const noise = [
    'scan',
    rotation % 90 === 0 ? `rotated-${rotation}` : 'skewed',
    'speckle',
  ];
  if (asPdf) {
    const pages: PdfPage[] = [{ kind: 'image', image }];
    return {
      name: 'account-form.pdf',
      mediaType: 'application/pdf',
      format: 'pdf-scan',
      bytes: writePdf(pages),
      mentions: [mention],
      images: [{ member: '', page: 1, rotation, lines, bytes: png }],
      members: [],
      noise,
    };
  }
  return {
    name: 'account-form.png',
    mediaType: 'image/png',
    format: 'png-scan',
    bytes: png,
    mentions: [mention],
    images: [{ member: '', page: 1, rotation, lines, bytes: png }],
    members: [],
    noise,
  };
}

/** Email: the flag decision in the body and a scanned report form attached; sometimes a two-message mailbox. */
export function renderMail(context: CaseContext): RenderedFile {
  const { random, caseId, entities } = context;
  const flagged = factsOf(context, 'flagged')[0] as TruthFact;
  const report = factsOf(context, 'filed_report')[0] as TruthFact;
  const officer = entities.get(flagged.entityIds[2] ?? '')?.name ?? '';
  const language = random.pick<Language>(['en', 'vi']);
  const sentence = renderFact(random, flagged, entities, language);
  const reportScan = scan(context, report, 'report-scan.png');
  const greeting =
    language === 'vi' ? 'Kính gửi bộ phận tuân thủ,' : 'Dear compliance team,';
  const message: MailMessage = {
    from: `"${officer}" <officer.${caseId}@example.invalid>`,
    to: `compliance.${caseId}@example.invalid`,
    subject:
      language === 'vi'
        ? `Giao dịch cần rà soát ${caseId}`
        : `Transaction review ${caseId}`,
    date: 'Thu, 01 Jan 2026 09:00:00 +0700',
    messageId: `${caseId}.flag@example.invalid`,
    body: [greeting, '', sentence.text, '', filler(random, language)].join(
      '\n'
    ),
    attachments: [
      {
        filename: 'report-scan.png',
        mediaType: 'image/png',
        bytes: encodePng(reportScan.image),
      },
    ],
  };
  const mentions: RenderedMention[] = [
    {
      factId: flagged.id,
      member: '',
      page: 1,
      channel: 'email-body',
      language,
      evidence: sentence.evidence,
    },
    reportScan.mention,
  ];
  const images: RenderedImage[] = [
    {
      member: 'report-scan.png',
      page: 1,
      rotation: reportScan.rotation,
      lines: reportScan.lines,
      bytes: message.attachments[0]?.bytes as Uint8Array,
    },
  ];
  const members = message.attachments.map(({ filename, mediaType, bytes }) => ({
    name: filename,
    mediaType,
    bytes,
  }));
  if (random.chance(0.3)) {
    const reply: MailMessage = {
      ...message,
      subject: `Re: ${message.subject}`,
      messageId: `${caseId}.reply@example.invalid`,
      body:
        language === 'vi'
          ? 'Đã nhận, chúng tôi sẽ xử lý.\nFrom the desk: received.'
          : 'Received, we will follow up.\nFrom the desk: received.',
      attachments: [],
    };
    // Mailbox readers file each message's attachments under `message-N/`.
    const inMessage = (member: string) =>
      member ? `message-1/${member}` : member;
    return {
      name: 'thread.mbox',
      mediaType: 'application/mbox',
      format: 'mbox',
      bytes: utf8(renderMbox([message, reply])),
      mentions: mentions.map((mention) => ({
        ...mention,
        member: inMessage(mention.member),
      })),
      images: images.map((image) => ({
        ...image,
        member: inMessage(image.member),
      })),
      members: members.map((member) => ({
        ...member,
        name: inMessage(member.name),
      })),
      noise: ['mailbox'],
    };
  }
  return {
    name: 'review.eml',
    mediaType: 'message/rfc822',
    format: 'eml',
    bytes: utf8(renderEml(message)),
    mentions,
    images,
    members,
    noise: ['attachment'],
  };
}

/** Archive: plain-text notes and a nested ledger copy; sometimes an unknown binary member. */
export function renderArchive(context: CaseContext): RenderedFile {
  const { random } = context;
  const mentions: RenderedMention[] = [];
  const notes: string[] = [];
  for (const fact of factsOf(context, 'transfer').slice(0, 2)) {
    const language = random.pick<Language>(['en', 'vi']);
    const sentence = renderFact(random, fact, context.entities, language);
    notes.push(sentence.text);
    mentions.push({
      factId: fact.id,
      member: 'notes/notes.txt',
      page: 1,
      channel: 'text-layer',
      language,
      evidence: sentence.evidence,
    });
  }
  const members: RenderedMember[] = [
    {
      name: 'notes/notes.txt',
      mediaType: 'text/plain',
      bytes: utf8(notes.join('\n\n')),
    },
  ];
  const noise = ['archive'];
  if (random.chance(0.4)) {
    const blob = new Uint8Array(64);
    for (let index = 0; index < blob.length; index++)
      blob[index] = random.int(0, 255);
    blob[0] = 0x00;
    blob[1] = 0xfe;
    members.push({
      name: 'export/legacy.dat',
      mediaType: 'application/octet-stream',
      bytes: blob,
    });
    noise.push('unknown-member');
  }
  members.push({
    name: 'readme.txt',
    mediaType: 'text/plain',
    bytes: utf8(base64(utf8(context.caseId)) + '\n'),
  });
  const entries: Record<string, Uint8Array> = {};
  for (const member of members) entries[member.name] = member.bytes;
  return {
    name: 'bundle.zip',
    mediaType: 'application/zip',
    format: 'zip',
    bytes: zip(entries),
    mentions,
    images: [],
    members,
    noise,
  };
}

export const caseRenderers = [
  renderMemo,
  renderLedger,
  renderMail,
  renderScan,
  renderArchive,
] as const;
