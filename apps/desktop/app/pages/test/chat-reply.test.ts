import { expect, test } from 'bun:test';
import { startsSession } from '../src/ui/components/conversation-text';
import { replyDraft } from '../src/ui/routes/chat/reply';

test('a reply quotes only an excerpt and keeps draft whitespace intact', () => {
  const draft = '  Đèn lồng\n  ';
  const next = replyDraft('**Giấy dó** [1]', draft);
  expect(next).toBe('> Giấy dó\n\n' + draft);
  expect(replyDraft('**Giấy dó** [1]', next!)).toBe(next);
  expect(replyDraft('x'.repeat(15000), '')!.length).toBeLessThan(300);
  expect(replyDraft('Paper', 'a'.repeat(1991))?.length).toBe(2000);
  expect(replyDraft('Paper', 'a'.repeat(1999))).toBeUndefined();
});

test('nearby exchanges share a time marker, a pause or midnight starts another', () => {
  const at = new Date(2026, 11, 27, 12).getTime();
  expect(startsSession(at)).toBe(true);
  expect(startsSession(at + 60000, at)).toBe(false);
  expect(startsSession(at + 3600001, at)).toBe(true);
  expect(startsSession(at + 43200000, at + 43199000)).toBe(true);
});
