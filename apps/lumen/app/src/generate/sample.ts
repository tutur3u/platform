import { BIRTHDAY } from '../domain/birthday';
import { REPEAT } from '../domain/repeat';
import type { Field } from '../domain/fields';
import type { GenerateInput, Generator, Locale } from './types';

const WORDS: Record<Locale, { subjects: string[]; people: string[]; sentence: string }> = {
  en: {
    subjects: ['Weekly review', 'Launch checklist', 'Customer interview', 'Budget draft', 'Reading list'],
    people: ['Alex Morgan', 'Sam Rivera', 'Jordan Lee', 'Casey Brooks', 'Robin Patel'],
    sentence: 'Sample text created offline. Connect an AI provider to generate real content.',
  },
  vi: {
    subjects: ['Tổng kết tuần', 'Danh sách ra mắt', 'Phỏng vấn khách hàng', 'Bản nháp ngân sách', 'Sách cần đọc'],
    people: ['Nguyễn Minh An', 'Trần Thu Hà', 'Lê Quốc Bảo', 'Phạm Gia Linh', 'Võ Anh Khoa'],
    sentence: 'Nội dung mẫu được tạo ngoại tuyến. Kết nối nhà cung cấp AI để tạo nội dung thật.',
  },
};

const pick = <T>(list: T[], index: number) => list[index % list.length] as T;

function value(field: Field, index: number, locale: Locale) {
  const words = WORDS[locale];
  const person = pick(words.people, index);
  switch (field.type) {
    case 'number':
      return (index + 1) * 10;
    case 'boolean':
      return index % 3 === 0;
    case 'date':
      return new Date(Date.UTC(2027, 0, 1 + index * 3)).toISOString().slice(0, 10);
    case 'choice':
      return pick(field.options ?? [''], index);
    case 'relation':
      return null;
    case 'longtext':
      return words.sentence;
    default:
      if (field.key === 'email') return `sample${index + 1}@example.com`;
      if (field.key === 'phone') return `+1 555 01${String(index % 100).padStart(2, '0')}`;
      if (field.key === 'name') return person;
      if (field.key === 'tags') return 'sample, offline';
      if (field.key === 'start_time') return `${String(8 + (index % 9)).padStart(2, '0')}:00`;
      if (field.key === 'end_time') return `${String(9 + (index % 9)).padStart(2, '0')}:00`;
      if (field.key === 'currency') return 'USD';
      if (field.key === REPEAT.key) return null;
      if (field.key === BIRTHDAY.key) return `${1980 + (index % 25)}-${String(1 + (index * 5) % 12).padStart(2, '0')}-${String(1 + (index * 7) % 28).padStart(2, '0')}`;
      return `${pick(words.subjects, index)} ${index + 1}`;
  }
}

/** Offline placeholder records: no model, no network, no key. */
export const sampleGenerator: Generator = {
  id: 'sample',
  label: 'Sample data (offline)',
  defaultModel: '',
  ready: async () => true,
  generate: async ({ fields, count, locale }: GenerateInput) =>
    Array.from({ length: count }, (_, index) =>
      Object.fromEntries(fields.map((field) => [field.key, value(field, index, locale)]))
    ),
};
