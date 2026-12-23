import { expect, test } from 'bun:test';
import { normalized } from '../src/domain/unicode';

test('Vietnamese and every other text a person writes come out exactly as before', () => {
  const texts = ['Hợp đồng thuê nhà của Đặng Thị Ngọc, trả trước 1.200.000đ', 'Quý khách vui lòng thuỷ chung', 'Crème brûlée, Ångström, ﬁn, ½', 'ภาษาไทยที่นี่', 'हिन्दी में लिखा', '한국어', '👩🏽‍💻 ❤️'];
  for (const text of texts) {
    for (const form of ['NFC', 'NFD', 'NFKC', 'NFKD'] as const) {
      expect(normalized(text, form)).toBe(text.normalize(form));
      expect(normalized(text.normalize('NFD'), form)).toBe(text.normalize(form));
    }
  }
  expect(normalized(`a${'\u0301\u0323'.repeat(10_000)}`).length).toBeLessThan(10);
});
