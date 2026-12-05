import { expect, test } from 'vitest';
import {
  encodePng,
  renderDocx,
  renderEml,
  renderXlsx,
  writePdf,
  zip,
} from '@tuturuuu/research-generator';
import {
  flattenIngested,
  ingestFile,
  sniff,
  splitMbox,
  type IngestedFile,
} from '../src';
import {
  powerPointStream,
  utf16,
  wordStreams,
  workbookStream,
  writeCfb,
} from './fixtures/cfb-writer';
import { artifact, setup } from './helpers';

const text = (value: string) => new TextEncoder().encode(value);

test('format detection reads content, not the extension', () => {
  const pdf = writePdf([{ kind: 'text', lines: ['Quarterly filing'] }]);
  expect(sniff(pdf, 'notes.txt').format).toBe('pdf');
  expect(
    sniff(
      encodePng({ width: 1, height: 1, pixels: new Uint8Array([255]) }),
      'scan.pdf'
    )
  ).toMatchObject({ format: 'image', mediaType: 'image/png' });
  expect(sniff(renderDocx(['Hello']), 'archive.zip').format).toBe('docx');
  expect(sniff(renderXlsx('S', [['a']]), 'sheet.bin').format).toBe('xlsx');
  expect(sniff(zip({ 'a.txt': text('x') }), 'report.docx').format).toBe('zip');
  expect(
    sniff(
      text(
        'From: a@example.invalid\nTo: b@example.invalid\nSubject: Hi\n\nBody'
      ),
      'message'
    ).format
  ).toBe('eml');
  expect(
    sniff(
      text(
        'From sender Thu Jan 1 2026\nFrom: a@example.invalid\nSubject: x\n\nhi\n'
      ),
      'box'
    ).format
  ).toBe('mbox');
  expect(
    sniff(text('date;amount\n2026-01-01;5\n2026-01-02;7\n'), 'export.dat')
      .format
  ).toBe('csv');
  expect(
    sniff(text('Một ghi chú, viết tay.\nKhông phải bảng.'), 'note.txt').format
  ).toBe('text');
  expect(sniff(new Uint8Array([0, 1, 2, 3, 250, 251]), 'blob.txt').format).toBe(
    'unknown'
  );
  expect(
    sniff(writeCfb({ WordDocument: new Uint8Array(600) }), 'x.bin').format
  ).toBe('doc');
  expect(
    sniff(writeCfb({ Workbook: new Uint8Array(10) }), 'x.bin').format
  ).toBe('xls');
  expect(
    sniff(writeCfb({ 'PowerPoint Document': new Uint8Array(10) }), 'x.bin')
      .format
  ).toBe('ppt');
  expect(
    sniff(writeCfb({ Contents: new Uint8Array(32) }), 'x.doc')
  ).toMatchObject({
    format: 'unknown',
    mediaType: 'application/x-ole-storage',
  });
  expect(
    sniff(writeCfb({ '__substg1.0_0037001F': new Uint8Array(2) }), 'x').format
  ).toBe('msg');
  expect(
    sniff(new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4]), 'a.7z')
      .format
  ).toBe('7z');
});

async function readOne(
  name: string,
  bytes: Uint8Array
): Promise<{
  result: IngestedFile;
  pages: string[];
  env: Awaited<ReturnType<typeof setup>>;
}> {
  const env = await setup();
  const result = await ingestFile({ projectId: 'p', name, bytes }, env);
  const pages = result.normalizedBlobKey
    ? (await artifact(env, result.normalizedBlobKey)).pages.map(
        (page) => page.text
      )
    : [];
  return { result, pages, env };
}

test('Outlook .msg yields people, subject, body and attachment children', async () => {
  const msg = writeCfb({
    '__substg1.0_0037001F': utf16('Báo cáo giao dịch'),
    '__substg1.0_0C1A001F': utf16('Lê Thị Vân'),
    '__substg1.0_0E04001F': utf16('Compliance Desk'),
    '__substg1.0_1000001F': utf16('Please review TX12345678 before Friday.'),
    '__attach_version1.0_#00000000': {
      '__substg1.0_3707001F': utf16('ledger.csv'),
      '__substg1.0_37010102': text('ref,amount\nTX12345678,5000\n'),
    },
    '__attach_version1.0_#00000001': {
      '__substg1.0_3707001F': utf16('../../escape.txt'),
      '__substg1.0_37010102': text('x'.repeat(5000)),
    },
  });
  const { result, pages } = await readOne('mail.msg', msg);
  expect(result.status).toBe('read');
  expect(result.detected?.format).toBe('msg');
  expect(pages[0]).toContain('Subject: Báo cáo giao dịch');
  expect(pages[0]).toContain('From: Lê Thị Vân');
  expect(pages[0]).toContain('Please review TX12345678');
  expect(result.children.map((child) => child.path)).toEqual([
    'mail.msg!/ledger.csv',
    'mail.msg!/_unsafe/escape.txt',
  ]);
  expect(result.children[0]?.detected?.format).toBe('csv');
  expect(result.children[1]?.unsafeName).toBe('../../escape.txt');
  expect(result.children[1]?.warnings).toContain('unsafe-member-name');
});

test('legacy Word, Excel and PowerPoint files are read from their compound streams', async () => {
  const doc = await readOne(
    'memo.doc',
    writeCfb(wordStreams('Công ty Lam Phong\rfiled report STR-123456\r'))
  );
  expect(doc.result.status).toBe('read');
  expect(doc.pages.join('\n')).toContain('filed report STR-123456');
  expect(doc.pages.join('\n')).toContain('Công ty Lam Phong');

  const xls = await readOne(
    'ledger.xls',
    writeCfb({
      Workbook: workbookStream(
        'Ledger',
        ['Account', 'Bên nhận'],
        [1250000, 42]
      ),
    })
  );
  expect(xls.result.status).toBe('read');
  expect(xls.pages[0]).toContain('Sheet: Ledger');
  expect(xls.pages[0]).toContain('Account | Bên nhận');
  expect(xls.pages[0]).toContain('1250000 | 42');

  const ppt = await readOne(
    'deck.ppt',
    writeCfb({
      'PowerPoint Document': powerPointStream([
        ['Slide one'],
        ['Rủi ro', 'Next steps'],
      ]),
    })
  );
  expect(ppt.result.status).toBe('read');
  expect(ppt.pages).toEqual(['Slide one', 'Rủi ro\nNext steps']);
});

test('damaged legacy files are kept with lossy text, and broken files are flagged unreadable', async () => {
  const damaged = await readOne(
    'broken.doc',
    writeCfb({ WordDocument: text('garbage text block here'.padEnd(700, ' ')) })
  );
  expect(damaged.result.status).toBe('partial');
  expect(damaged.result.warnings).toContain('lossy-text-fallback');
  expect(damaged.result.documentId).toBeDefined();

  const pdf = await readOne('cut.pdf', text('%PDF-1.7\n1 0 obj\n<<'));
  expect(pdf.result.status).toBe('unreadable');
  expect(pdf.result.flag).toBe('unreadable');
  expect(pdf.result.documentId).toBeDefined();
  const stored = await pdf.env.store.get(
    'documents',
    'p',
    pdf.result.documentId as string
  );
  expect(stored).toMatchObject({
    flag: 'unreadable',
    kind: 'pdf',
    sha256: pdf.result.sha256,
  });
  expect(
    await pdf.env.blobs.get('p', `files/${pdf.result.sha256}`, 1024)
  ).not.toBeNull();

  const sevenZip = await readOne(
    'a.7z',
    new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4])
  );
  expect(sevenZip.result).toMatchObject({
    status: 'unreadable',
    flag: 'unreadable',
  });
});

test('email attachments recurse, including forwarded messages and archives inside them', async () => {
  const inner = renderEml({
    from: 'a@example.invalid',
    to: 'b@example.invalid',
    subject: 'Inner',
    date: 'Thu, 01 Jan 2026 09:00:00 +0700',
    messageId: 'inner@example.invalid',
    body: 'Inner body TX99887766',
    attachments: [],
  });
  const outer = renderEml({
    from: 'c@example.invalid',
    to: 'd@example.invalid',
    subject: 'Fwd: evidence',
    date: 'Thu, 01 Jan 2026 10:00:00 +0700',
    messageId: 'outer@example.invalid',
    body: 'See attached.',
    attachments: [
      {
        filename: 'inner.eml',
        mediaType: 'message/rfc822',
        bytes: text(inner),
      },
      {
        filename: 'pack.zip',
        mediaType: 'application/zip',
        bytes: zip({ 'deep/notes.txt': text('Deep note TX11112222') }),
      },
    ],
  });
  const { result, env } = await readOne('outer.eml', text(outer));
  const all = flattenIngested([result]);
  expect(all.map((entry) => entry.path)).toEqual([
    'outer.eml',
    'outer.eml!/inner.eml',
    'outer.eml!/pack.zip',
    'outer.eml!/pack.zip!/deep/notes.txt',
  ]);
  const notes = all.at(-1) as IngestedFile;
  expect(
    (await artifact(env, notes.normalizedBlobKey as string)).pages[0]?.text
  ).toBe('Deep note TX11112222');
  const forwarded = all[1] as IngestedFile;
  expect(
    (await artifact(env, forwarded.normalizedBlobKey as string)).pages[0]?.text
  ).toContain('Inner body TX99887766');
});

test('mboxrd separators and quoted From lines are handled', () => {
  const box =
    'From a Thu Jan 1 2026\nSubject: one\n\n>From the desk\n\nFrom b Thu Jan 1 2026\nSubject: two\n\nbody\n';
  const messages = splitMbox(box, 10);
  expect(messages).toHaveLength(2);
  expect(messages[0]).toContain('\nFrom the desk');
  expect(() => splitMbox(box, 1)).toThrow('maxMessages');
});

test('pdf pages beyond the page cap are truncated, not dropped silently', async () => {
  const env = await setup();
  const pdf = writePdf(
    Array.from({ length: 5 }, (_, index) => ({
      kind: 'text' as const,
      lines: [`Page ${index + 1} of the policy manual`],
    }))
  );
  const result = await ingestFile(
    { projectId: 'p', name: 'manual.pdf', bytes: pdf },
    env,
    { limits: { maxPagesPerDocument: 3 } }
  );
  expect(result).toMatchObject({
    status: 'partial',
    pages: 3,
    truncated: true,
  });
  const pages = (await artifact(env, result.normalizedBlobKey as string)).pages;
  expect(pages.map((page) => page.text)).toEqual([
    'Page 1 of the policy manual',
    'Page 2 of the policy manual',
    'Page 3 of the policy manual',
  ]);
  expect(pages[0]?.source).toBe('text-layer');
});
