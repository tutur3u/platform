import { expect, test } from 'bun:test';
import { en, vi } from '../src/ui/app/texts/chat';
import { PART_NAMES, partAt } from '../src/ui/routes/chat/library';

test('native Chat explains what follows and who can see history', () => {
  expect(en['chat.app.coming']).toContain('Your data is kept');
  expect(vi['chat.app.coming']).toContain(
    'Dữ liệu của bạn vẫn được giữ nguyên'
  );
  expect(en['chat.app.shared']).toContain('Anyone who uses this Mac account');
  expect(vi['chat.app.shared']).toContain('Ai dùng tài khoản macOS này');
  const later = [
    ['import', 'nhập dữ liệu'],
    ['activity', 'hoạt động'],
  ] as const;
  for (const [english, vietnamese] of later) {
    expect(en['chat.app.coming']).toContain(english);
    expect(vi['chat.app.coming']).toContain(vietnamese);
  }
  // These are in Settings now.
  expect(en['chat.app.coming']).not.toMatch(/model settings|keys/i);
  expect(vi['chat.app.coming']).not.toMatch(/cài đặt mô hình|khóa/i);
});

test('a refusal never sends someone to an unavailable screen', () => {
  for (const words of [en, vi]) {
    for (const text of [
      words['chat.app.noModels'],
      words['chat.app.why.offline'],
      words['chat.app.why.web_on'],
      words['chat.app.why.web_ours'],
      words['chat.app.why.offline_lmstudio'],
      words['chat.app.why.too_large'],
    ]) {
      expect(text.length).toBeGreaterThan(0);
      expect(text).not.toMatch(/settings|open (it in )?lumen/i);
      expect(text).not.toMatch(/cài đặt|mở (trong )?lumen/i);
      expect(text).not.toMatch(/turn offline off|tắt chế độ ngoại tuyến/i);
    }
  }
});

test('each page beside Chat has a name, an address and nothing else', () => {
  expect(PART_NAMES).toEqual(['records', 'graph', 'memory']);
  for (const name of PART_NAMES) {
    expect(partAt(['chat', name])).toBe(name);
    expect(en[`chat.app.part.${name}`]).toBeTruthy();
    expect(vi[`chat.app.part.${name}`]).toBeTruthy();
    // What is there already isn't said to come later.
    expect(en['chat.app.coming']).not.toContain(name);
  }
  expect(partAt(['chat'])).toBeUndefined();
  expect(partAt(['chat', 'import'])).toBeUndefined();
  expect(partAt(['chat', 'toString'])).toBeUndefined();
});

test('Chat uses the visible app names and explains the offline refusal', () => {
  for (const words of [en, vi]) {
    for (const text of Object.values(words)) {
      expect(text).not.toMatch(/\blumen\b/i);
    }
    const offline = words['chat.app.why.offline_lmstudio'];
    expect(offline).toContain('LM Studio');
    expect(offline).toContain('Ollama');
    expect(offline).toMatch(/offline|ngoại tuyến/i);
  }
});
