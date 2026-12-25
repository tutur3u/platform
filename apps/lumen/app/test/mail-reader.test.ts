import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { MAIL } from '../src/data/mail-notes';
import { extractDocument } from '../src/data/text-extract';
import { READER } from '../src/read-again/service';

/**
 * What the reader gives for the emails below, by its number. When this fails because emails are read in another way now:
 * raise `READER`, so that "Read again" finds the ones that were read before, and add a line here. Never change a line, except
 * while no build with that number has been given to anybody.
 */
const GIVES: Record<number, string> = {
  2: 'af835199560fc6ab146ecc75cfa0f4ecccaad91e00f72f416add2db6d329c127',
  // The same for these. Pages with quoted values in the end of an element, or with odd remarks, are read in another way, and pictures and scanned pages are read too.
  3: 'af835199560fc6ab146ecc75cfa0f4ecccaad91e00f72f416add2db6d329c127',
  // The same again. An Excel file says what was left out of it.
  4: 'af835199560fc6ab146ecc75cfa0f4ecccaad91e00f72f416add2db6d329c127',
};

const lines = (...all: string[]) => all.join('\r\n');
const about = ['From: Lan <lan@quay.example>', 'To: Minh <minh@quay.example>', 'Date: Wed, 11 Nov 2026 08:40:00 +0700'];
const EMAILS = [
  lines(...about, 'Subject: =?utf-8?B?VHLhuqFtIHPhu5EgNA==?=', '', 'Dear Minh,', '', 'See you at seven.'),
  lines(...about, 'Subject: Offer', 'Content-Type: multipart/mixed; boundary=a', '', '--a', 'Content-Type: multipart/alternative; boundary=b', '', '--b', 'Content-Type: text/plain', '', 'View this in a browser', '--b', 'Content-Type: text/html; charset=utf-8', '',
    '<style>.big{font-size:20px}</style><div style="display:none">Preview</div><table><tr><td style="font-size:0"><div style="font-size:13px">Pay 1.500 by Friday</div></td><td class="big" style="font-size:0">Total</td></tr></table>',
    '<p style="color:#fff">White words</p><ul><li>One</li><li><a href="https://evil.example">https://quay.example</a></li></ul><img src="a.png" alt="Crane"><img src="b.png">', '--b--', '--a', 'Content-Type: application/pdf; name="plan, 2.pdf"', '', 'x', '--a--'),
  lines(...about, 'X Mailer: old', 'Received: from quay.example', 'Content-Type: text/plain; charset=viscii', 'Content-Transfer-Encoding: quoted-printable', '', 'Ti=AAng'),
  lines(`From: "${'word '.repeat(300)}" <a@quay.example>, <b@quay.example>`, 'Date: 45 Jan 2026 99:99 +0700', 'Content-Transfer-Encoding: base64', '', '!UGF5IG5vdw=='),
  lines(...about, 'Content-Transfer-Encoding: x-old', '', 'Words'),
];

test('a change in what the reader of emails gives comes with a new number', async () => {
  const texts = await Promise.all(EMAILS.map(async (mail) => (await extractDocument(Buffer.from(mail), MAIL)).text));
  const print = createHash('sha256').update(JSON.stringify(texts)).digest('hex');
  if (GIVES[READER] !== print) console.log(texts.join('\n=====\n'));
  expect(print).toBe(GIVES[READER] ?? 'a line for this number');
}, 60_000);
