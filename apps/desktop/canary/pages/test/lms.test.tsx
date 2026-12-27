import { afterEach, describe, expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { briefHere } from '../../src/shared/apps/words';
import { tileInfo } from '../../src/shared/apps/tile-info';
import { en, vi } from '../src/ui/app/texts/lms';
import { I18nProvider } from '../src/ui/i18n';
import { LmsView } from '../src/ui/routes/lms';

const GLOBALS = ['navigator', 'document'] as const;
const saved = new Map<string, PropertyDescriptor | undefined>();

function setGlobal(name: (typeof GLOBALS)[number], value: unknown) {
  if (!saved.has(name))
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, value });
}

afterEach(() => {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  saved.clear();
});

function draw(language: 'en' | 'vi') {
  setGlobal('navigator', { language });
  setGlobal('document', { documentElement: { lang: '' } });
  return renderToString(
    <I18nProvider>
      <LmsView />
    </I18nProvider>
  );
}

describe('LMS page', () => {
  for (const [locale, audience, availability, label, learner, teacher] of [
    [
      'en',
      'For school administrators',
      'not available',
      'School administration',
      'For learners',
      'Teachers and lecturers',
    ],
    [
      'vi',
      'Dành cho quản trị viên trường học',
      'chưa có',
      'Quản trị trường học',
      'Dành cho người học',
      'Giáo viên và giảng viên',
    ],
  ] as const) {
    test(`LMS has its own administration page in ${locale}`, () => {
      const html = draw(locale);
      expect(html).toContain((locale === 'en' ? en : vi)['lms.title']);
      expect(html).toContain(audience);
      expect(html).toContain(availability);
      expect(html).not.toMatch(/<(button|a)\b|role="(button|link)"/i);
      expect(briefHere('lms', locale)).toBe(label);
      expect(tileInfo('lms', true)?.[locale]).toBe(label);
      expect(tileInfo('learn', false)?.[locale]).toBe(learner);
      expect(tileInfo('teach', false)?.[locale]).toBe(teacher);
    });
  }

  test('English and Vietnamese have the same lms.* keys and no workspace text', () => {
    expect(Object.keys(vi)).toEqual(Object.keys(en));
    for (const [key, value] of Object.entries(en)) {
      expect(key.startsWith('lms.')).toBe(true);
      expect(value.toLowerCase()).not.toContain('workspace');
    }
    for (const value of Object.values(vi))
      expect(value.toLowerCase()).not.toContain('không gian');
  });
});
