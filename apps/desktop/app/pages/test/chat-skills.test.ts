import { expect, test } from 'bun:test';
import { BUILTIN_TEXT } from '../src/studio/builtin-text';
import { BUILTIN_KEYS } from '../src/studio/builtin';
import { availableSkills, previewSkill, skillDraft } from '../src/ui/routes/chat/skill-draft';

test('the list exposes only enabled built-in skills', () => {
  expect(availableSkills(['meeting'])).toEqual(BUILTIN_KEYS.slice(1));
  expect(availableSkills(BUILTIN_KEYS)).toEqual([]);
  for (const bad of [null, ['auto'], ['week', 'week'], ['custom'], [{}]]) {
    expect(() => availableSkills(bad)).toThrow();
  }
});

test('insert exactly what was previewed once and preserve all typed text', () => {
  for (const key of BUILTIN_KEYS) {
    for (const language of ['en', 'vi'] as const) {
      const draft = '  Câu hỏi\n  ';
      const day = new Date(2026, 11, 29);
      const text = previewSkill(key, language, day, false);
      expect(text).toContain("2026-12-29");
      const words = BUILTIN_TEXT[language];
      expect(text).toBe([words.follow + ' ' + words.today + ' 2026-12-29.', words.skills[key].full, words.rule].join('\n'));
      const brief = previewSkill(key, language, day, true);
      expect(brief).toBe([words.follow + ' ' + words.today + ' 2026-12-29.', words.skills[key].short, words.shortRule].join('\n'));
      expect(brief.length).toBeLessThan(text.length);
      const next = skillDraft(text, draft);
      expect(next).toBe(text + '\n\n' + draft);
      expect(skillDraft(text, next!)).toBe(next);
      const room = 2_000 - text.length - 2;
      expect(skillDraft(text, 'x'.repeat(room))?.length).toBe(2_000);
      expect(skillDraft(text, 'x'.repeat(room + 1))).toBeUndefined();
    }
  }
});
