import { expect, test } from 'bun:test';
import { sideListOf } from '../../src/main/side/check';
import { plainList } from '../src/ui/app/side';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { cmsList } from '../src/ui/routes/cms/side-list';

const row = (id: string, title: string, parent: string | null = null) => ({
  id,
  title,
  parent,
  line: '',
  changed_at: 1,
});

test('CMS lists just the entries of the open section and clears hidden selection', () => {
  for (const words of [en, vi]) {
    const sections = [row('s', 'News'), row('other', 'Other')];
    const entries = [
      row('a', 'Morning', 's'),
      row('b', 'Evening', 's'),
      row('c', 'Morning', 'other'),
    ];
    const read = (section?: string, typed = '') =>
      sideListOf(
        plainList(
          cmsList(
            sections,
            entries,
            section,
            'b',
            typed,
            4,
            (key) => words[key]
          )
        ),
        'cms'
      );
    expect(read()?.groups[0]?.rows[0]?.end?.shown).toBe('2');
    expect(read('s')?.selected).toBe('b');
    const found = read('s', 'morning');
    expect(found?.groups[0]?.rows.map(({ id }) => id)).toEqual(['a']);
    expect(found?.groups[0]?.rows[0]?.icon).toBe('FileText');
    expect(found?.selected).toBeUndefined();
    expect(found?.search?.clears).toBe(4);
    expect(read('s', 'missing')?.message?.text).toBe(words['cms.noMatch']);
  }
});
