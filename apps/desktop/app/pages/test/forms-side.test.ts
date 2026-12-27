import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  NOT_IN_SIDE_TEXT,
  SIDE_LIMITS,
  searchWords,
} from '../../src/shared/side/list';
import { sideListOf } from '../../src/main/side/check';
import { plainList } from '../src/ui/app/side';
import { en as formsEn, vi as formsVi } from '../src/ui/app/texts/forms';
import type { Language, useI18n } from '../src/ui/i18n';
import type { Row } from '../src/ui/routes/forms/calls';
import {
  type FormsInSide,
  formsShortcut,
  formsSideOf,
  isKnownFormId,
} from '../src/ui/routes/forms/side-list';
import { formsSideEn, formsSideVi } from '../src/ui/routes/forms/side-texts';

const APP_EN: Record<string, string> = {
  ...formsEn,
  'app.retry': 'Try again',
};
const APP_VI: Record<string, string> = {
  ...formsVi,
  'app.retry': 'Thử lại',
};

const makeT =
  (language: Language): ReturnType<typeof useI18n>['t'] =>
  (key, values = {}) => {
    const words = language === 'vi' ? APP_VI : APP_EN;
    return (words[key] ?? key).replace(/\{(\w+)\}/g, (_, name) =>
      String(values[name])
    );
  };

const NOW = new Date(2026, 11, 26, 14, 0).getTime();
const at = (day: number, hour: number) =>
  new Date(2026, 11, day, hour, 5).getTime();

const row = (id: string, title: string, changedAt: number): Row => ({
  id,
  title,
  changed_at: changedAt,
});

const SAMPLE: readonly Row[] = [
  row('11111111-1111-4111-8111-111111111111', 'Feedback survey', at(26, 13)),
  row('22222222-2222-4222-8222-222222222222', 'Event RSVP', at(25, 19)),
  row('33333333-3333-4333-8333-333333333333', 'Volunteer intake', at(20, 9)),
];

const build = (more: Partial<FormsInSide> = {}, language: Language = 'en') =>
  formsSideOf(
    { all: SAMPLE, answers: '', clears: 0, ...more },
    { t: makeT(language), language },
    NOW
  );

test('forms group by day in EN and VI with file icon and full end.said labels', () => {
  const enList = plainList(build({}, 'en'));
  expect(enList.app).toBe('forms');
  expect(enList.groups.map((g) => g.id)).toEqual([
    'today',
    'yesterday',
    'earlier',
  ]);
  expect(enList.groups.map((g) => g.text)).toEqual([
    'Today',
    'Yesterday',
    'Earlier',
  ]);
  for (const group of enList.groups) {
    for (const item of group.rows) {
      expect(item.icon).toBe('file');
      expect(item.depth).toBeUndefined();
      expect(item.end?.shown).toBeTruthy();
      expect(item.end?.said).toContain('Changed at');
      expect(item.menu).toBe('form');
    }
  }

  const viList = plainList(build({}, 'vi'));
  expect(viList.name).toBe('Biểu mẫu');
  expect(viList.groups.map((g) => g.text)).toEqual([
    'Hôm nay',
    'Hôm qua',
    'Trước đó',
  ]);
  expect(viList.groups[0]?.rows[0]?.end?.said).toContain('Sửa lúc');
});

test('search preserves search.answers, returns one found group, and reports heard counts', () => {
  const hit = build({ answers: '  survey ' }, 'en');
  expect(hit.search?.answers).toBe(searchWords('  survey '));
  expect(hit.groups.map((g) => g.id)).toEqual(['found']);
  expect(hit.groups[0]?.rows.map((r) => r.id)).toEqual([SAMPLE[0]!.id]);
  expect(hit.heard).toBe('1 form found');
  expect(hit.message).toBeUndefined();

  const miss = build({ answers: 'nonexistent' }, 'vi');
  expect(miss.groups).toEqual([]);
  expect(miss.message?.text).toBe('Không tìm thấy biểu mẫu phù hợp');
  expect(miss.heard).toBe('Không tìm thấy biểu mẫu phù hợp');
});

test('loading, empty, and error states are distinct and error carries retry action', () => {
  const loading = build({ all: undefined });
  expect(loading.isLoading).toBe(true);
  expect(loading.message).toBeUndefined();

  const empty = build({ all: [] });
  expect(empty.isLoading).toBe(false);
  expect(empty.message?.isFault).toBeUndefined();
  expect(empty.message?.text).toBe('No forms yet');

  const fault = build({ all: undefined, fault: 'Could not read forms.' });
  expect(fault.isLoading).toBe(false);
  expect(fault.message?.isFault).toBe(true);
  expect(fault.message?.action?.id).toBe('again');
});

test('action keys are distinct and form menu has one delete action marked danger', () => {
  const fault = build({ all: undefined, fault: 'Locked' });
  const actions = [
    fault.create?.id,
    fault.message?.action?.id,
    ...(fault.menus?.form?.map((a) => a.id) ?? []),
  ].filter(Boolean);
  expect(new Set(actions).size).toBe(actions.length);
  const deletes = (fault.menus?.form ?? []).filter((a) => a.isDelete);
  expect(deletes).toHaveLength(1);
  expect(deletes[0]?.isDanger).toBe(true);
  expect(deletes[0]?.id).toBe('delete');
});

test('SIDE_LIMITS cap rows at 2,000, drop oversized ids, and strip invisible titles', () => {
  const many: Row[] = Array.from({ length: SIDE_LIMITS.rows + 5 }, (_, i) =>
    row(
      `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      `Form ${i}`,
      at(26, 12)
    )
  );
  const capped = plainList(build({ all: many }));
  const total = capped.groups.reduce((sum, g) => sum + g.rows.length, 0);
  expect(total).toBe(SIDE_LIMITS.rows);
  expect(capped.hint).toContain('2000');

  const odd = plainList(
    build({
      all: [
        row('44444444-4444-4444-8444-444444444444', '\u202e\u200f', at(26, 10)),
        row('x'.repeat(SIDE_LIMITS.id + 1), 'Oversized id', at(26, 10)),
      ],
    })
  );
  expect(odd.groups[0]?.rows).toHaveLength(1);
  expect(odd.groups[0]?.rows[0]?.text).toBe('Untitled form');
  expect(NOT_IN_SIDE_TEXT.test(odd.groups[0]?.rows[0]?.text ?? '')).toBe(false);
});

test('the main process takes a full list of long titles in EN and VI', () => {
  const all = Array.from({ length: SIDE_LIMITS.rows }, (_, n) =>
    row(`id-${n}`, 'Một tiêu đề rất dài '.repeat(30), at(26, 10))
  );
  for (const language of ['en', 'vi'] as const) {
    const list = plainList(build({ all }, language));
    expect(list.hint).toContain('2000');
    expect(sideListOf(list, 'forms')).not.toBeNull();
  }
});

test('search and create keyboard shortcuts are distinct and respect shared sidebar mode', () => {
  const base = {
    metaKey: true,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
  };
  expect(formsShortcut({ ...base, key: 'n' }, true)).toBe('new');
  expect(formsShortcut({ ...base, key: 'f' }, true)).toBe('search');
  expect(formsShortcut({ ...base, key: 'f' }, false)).toBeNull();
  expect(formsShortcut({ ...base, shiftKey: true, key: 'n' }, true)).toBeNull();
  expect(isKnownFormId(SAMPLE, SAMPLE[0]!.id)).toBe(true);
  expect(isKnownFormId(SAMPLE, 'stale-unknown-id')).toBe(false);
});

test('EN and VI side texts share identical keys and placeholders', () => {
  const enKeys = Object.keys(formsSideEn).sort();
  const viKeys = Object.keys(formsSideVi).sort();
  expect(viKeys).toEqual(enKeys);
  for (const key of enKeys) {
    const k = key as keyof typeof formsSideEn;
    const enSlots = [...formsSideEn[k].matchAll(/\{\w+\}/g)]
      .map((m) => m[0])
      .sort();
    const viSlots = [...formsSideVi[k].matchAll(/\{\w+\}/g)]
      .map((m) => m[0])
      .sort();
    expect(viSlots).toEqual(enSlots);
  }
});

test('Forms side files keep no HTML sinks, private logs, or new IPC names', () => {
  const files = [
    '../src/ui/routes/forms/side-list.ts',
    '../src/ui/routes/forms/side-texts.ts',
  ];
  const forbidden = [
    /dangerouslySetInnerHTML/,
    /\binnerHTML\b/,
    /console\.log/,
    /window\.tuturuuu/,
    /\/Users\//,
  ];
  for (const file of files) {
    const src = readFileSync(new URL(file, import.meta.url), 'utf8');
    for (const re of forbidden) expect(src).not.toMatch(re);
  }
  const viewSrc = readFileSync(
    new URL('../src/ui/routes/forms/index.tsx', import.meta.url),
    'utf8'
  );
  expect(viewSrc).toContain('useSide(side, handleSideEvent)');
  expect(viewSrc).toContain('hasSide()');
  expect(viewSrc).toContain("focusSide('search')");
  expect(viewSrc).toContain("focusSide('selected')");
  expect(viewSrc).toContain('setPendingDelete(null)');
  expect(viewSrc).toContain('epochRef.current');
});
