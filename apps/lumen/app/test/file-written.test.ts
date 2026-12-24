import { expect, test } from 'bun:test';
import { MAIL_NOTES } from '../src/data/mail-notes';
import { chatOfJson, chatOfLines } from '../src/previews/chat';
import { mailOf, slidesOf } from '../src/previews/written';

test('an email is taken apart into its people, its text and what is attached', () => {
  expect(mailOf('From: Ada <ada@example.com>\nTo: Bo <bo@example.com>\nDate: 2026-11-17 10:20 +0700\nSubject: Oven: the plan\nAttachments: plan.docx, photo.png (not read)\n\nHello Bo,\n\nplan.docx: see below.\n\nplan.docx:\nFirst\n\nSecond')).toEqual({
    subject: 'Oven: the plan',
    about: [{ label: 'from', value: 'Ada <ada@example.com>' }, { label: 'to', value: 'Bo <bo@example.com>' }, { label: 'date', value: '2026-11-17 10:20 +0700' }],
    notes: [], body: 'Hello Bo,\n\nplan.docx: see below.',
    files: [{ name: 'plan.docx', read: true, text: 'First\n\nSecond' }, { name: 'photo.png', read: false }],
  });
  expect(mailOf('Subject: Only this')).toMatchObject({ subject: 'Only this', body: '' });
  expect(mailOf('Just some words\n\nFrom: nobody')).toBeUndefined();
  const all = mailOf(`From: (not given)\nNote: ${MAIL_NOTES.ends} ${MAIL_NOTES.pictures}\nBcc: Bo\nReply-To: Cy\nAttachments: "a, b.pdf" (not read), c.txt (not read)\n\nNote: ${MAIL_NOTES.long}`)!;
  expect(all.about).toEqual([{ label: 'from', value: '(not given)' }, { label: 'bcc', value: 'Bo' }, { label: 'replyTo', value: 'Cy' }]);
  // Only what stands on top is Lumen's.
  expect(all.notes).toEqual(['ends', 'pictures']);
  expect(all.files).toEqual([{ name: 'a, b.pdf', read: false }, { name: 'c.txt', read: false }]);
});

test('slides keep their numbers, points and notes', () => {
  expect(slidesOf('Author: Ada\n\nSlide 1: Start\nWelcome\n  Second level\nNotes: Say hello\n\nSlowly\n\nSlide 3 (hidden)\nSlide 9: not a new one\nA\tB')).toEqual({
    before: 'Author: Ada',
    slides: [
      { number: 1, title: 'Start', hidden: false, lines: ['Welcome', '  Second level'], notes: 'Say hello\n\nSlowly' },
      { number: 3, title: '', hidden: true, lines: ['Slide 9: not a new one', 'A\tB'], notes: '' },
    ],
  });
  expect(slidesOf('No slides here')).toBeUndefined();
});

test('an export is a conversation only when every message says who, what and when', () => {
  const messages = [{ time: '2026-10-28 21:12', from: 'Ada', text: 'Hi' }, { time: '2026-10-28 21:15', from: 'Bo', text: ['See ', { type: 'link', text: 'this' }] }];
  expect(chatOfJson({ chat: 'Kitchen', messages })).toEqual({ name: 'Kitchen', lines: [{ from: 'Ada', text: 'Hi', day: '2026-10-28', time: '21:12' }, { from: 'Bo', text: 'See this', day: '2026-10-28', time: '21:15' }] });
  expect(chatOfJson([...messages].reverse())!.lines.map((line) => line.from)).toEqual(['Ada', 'Bo']);
  expect(chatOfJson([{ sender_name: 'Bo', content: 'b', timestamp_ms: 1_790_000_060_000 }, { sender_name: 'Ada', content: 'a', timestamp_ms: 1_790_000_000_000 }])!.lines.map((line) => line.text)).toEqual(['a', 'b']);
  expect(chatOfJson({ tickets: [{ id: 1, opened: '2026-10-06', by: 'Ada', title: 'Lamp' }, { id: 2, opened: '2026-10-07', by: 'Bo', title: 'Door' }] })).toBeUndefined();
  expect(chatOfJson([...messages, { note: 'something else' }])).toBeUndefined();
  expect(chatOfJson('x') ?? chatOfJson(null) ?? chatOfJson([])).toBeUndefined();
});

test('the lines of a messenger become a conversation, and other texts do not', () => {
  const text = '23/12/2026, 09:01 - Messages are encrypted.\n23/12/2026, 09:01 - Ada: Good morning\nand welcome\n23/12/2026, 09:02 - Bo: Hi: all well\n24/12/2026, 10:00 - Ada: Bye';
  expect(chatOfLines(text)!.lines).toEqual([
    { day: '23/12/2026', time: '09:01', from: 'Ada', text: 'Good morning\nand welcome' }, { day: '23/12/2026', time: '09:02', from: 'Bo', text: 'Hi: all well' }, { day: '24/12/2026', time: '10:00', from: 'Ada', text: 'Bye' },
  ]);
  expect(chatOfLines('[23/12/2026, 9:01:07 AM] Ada: One\n[23/12/2026, 9:02:07 AM] Bo: Two\n[23/12/2026, 9:03:07 AM] Bo: Three')!.lines[0]).toEqual({ day: '23/12/2026', time: '9:01 AM', from: 'Ada', text: 'One' });
  expect(chatOfLines(`They wrote:\n${text}`)).toBeUndefined();
  expect(chatOfLines('09:00 Kitchen: open\n10:00 Hall: open\n11:00 Bar: open')).toBeUndefined();
});
