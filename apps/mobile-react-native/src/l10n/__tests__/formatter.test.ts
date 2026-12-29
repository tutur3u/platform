import { formatMessage, resolvePluralCategory } from '../formatter';

describe('formatMessage', () => {
  describe('English plural one/other', () => {
    const template =
      '{count, plural, one{{count} member} other{{count} members}}';

    test('uses one branch for 1', () => {
      expect(formatMessage(template, { count: 1 }, 'en')).toBe('1 member');
    });

    test('uses other branch for 0 and counts greater than 1', () => {
      expect(formatMessage(template, { count: 0 }, 'en')).toBe('0 members');
      expect(formatMessage(template, { count: 5 }, 'en')).toBe('5 members');
    });

    test('replaces # with the formatted plural count', () => {
      const hashTemplate =
        '{count, plural, one{# active goal} other{# active goals}}';
      expect(formatMessage(hashTemplate, { count: 1 }, 'en')).toBe(
        '1 active goal'
      );
      expect(formatMessage(hashTemplate, { count: 12 }, 'en')).toBe(
        '12 active goals'
      );
    });
  });

  describe('Vietnamese plural other', () => {
    test('selects other for all cardinal counts in vi', () => {
      expect(resolvePluralCategory('vi', 0)).toBe('other');
      expect(resolvePluralCategory('vi', 1)).toBe('other');
      expect(resolvePluralCategory('vi', 2)).toBe('other');

      const template =
        '{count, plural, one{một thành viên} other{{count} thành viên}}';
      expect(formatMessage(template, { count: 1 }, 'vi')).toBe('1 thành viên');
      expect(formatMessage(template, { count: 4 }, 'vi')).toBe('4 thành viên');
    });

    test('formats # in Vietnamese plural templates', () => {
      const hashTemplate =
        '{count, plural, one{# mục tiêu hoạt động} other{# mục tiêu hoạt động}}';
      expect(formatMessage(hashTemplate, { count: 1 }, 'vi')).toBe(
        '1 mục tiêu hoạt động'
      );
      expect(formatMessage(hashTemplate, { count: 7 }, 'vi')).toBe(
        '7 mục tiêu hoạt động'
      );
    });
  });

  describe('exact matches =0 and =1', () => {
    const enTemplate =
      '{count, plural, =0{No results} =1{1 result} other{{count} results}}';
    const viTemplate =
      '{count, plural, =0{Không có kết quả} =1{1 kết quả} other{{count} kết quả}}';

    test('matches =0 and =1 before CLDR categories in English', () => {
      expect(formatMessage(enTemplate, { count: 0 }, 'en')).toBe('No results');
      expect(formatMessage(enTemplate, { count: 1 }, 'en')).toBe('1 result');
      expect(formatMessage(enTemplate, { count: 3 }, 'en')).toBe('3 results');
    });

    test('matches =0 and =1 before other in Vietnamese', () => {
      expect(formatMessage(viTemplate, { count: 0 }, 'vi')).toBe(
        'Không có kết quả'
      );
      expect(formatMessage(viTemplate, { count: 1 }, 'vi')).toBe('1 kết quả');
      expect(formatMessage(viTemplate, { count: 8 }, 'vi')).toBe('8 kết quả');
    });
  });

  describe('select expressions', () => {
    const linkKind =
      '{kind, select, pullRequest{Pull requests} commit{Commits} ciRun{CI runs} other{Links}}';
    const linkState = '{state, select, open{Open} merged{Merged} other{}}';

    test('picks matching branch or falls back to other', () => {
      expect(formatMessage(linkKind, { kind: 'pullRequest' }, 'en')).toBe(
        'Pull requests'
      );
      expect(formatMessage(linkKind, { kind: 'unknown' }, 'en')).toBe('Links');
    });

    test('supports empty select branch bodies', () => {
      expect(formatMessage(linkState, { state: 'merged' }, 'en')).toBe(
        'Merged'
      );
      expect(formatMessage(linkState, { state: 'unmapped' }, 'en')).toBe('');
    });
  });

  describe('numbers and dates', () => {
    test('formats decimal, integer, and percent numbers', () => {
      const expectedDecimal = new Intl.NumberFormat('en').format(1250.5);
      const expectedInteger = new Intl.NumberFormat('en', {
        maximumFractionDigits: 0,
      }).format(1250.5);
      const expectedPercent = new Intl.NumberFormat('en', {
        style: 'percent',
      }).format(0.42);

      expect(
        formatMessage('Total: {amount, number}', { amount: 1250.5 }, 'en')
      ).toBe(`Total: ${expectedDecimal}`);
      expect(
        formatMessage(
          'Rounded: {amount, number, integer}',
          { amount: 1250.5 },
          'en'
        )
      ).toBe(`Rounded: ${expectedInteger}`);
      expect(
        formatMessage('Done: {ratio, number, percent}', { ratio: 0.42 }, 'en')
      ).toBe(`Done: ${expectedPercent}`);
    });

    test('formats Date and timestamp values with date and time styles', () => {
      const sample = new Date(Date.UTC(2026, 11, 25, 14, 30, 0));
      const expectedShortDate = new Intl.DateTimeFormat('en', {
        dateStyle: 'short',
      }).format(sample);
      const expectedViDate = new Intl.DateTimeFormat('vi', {
        dateStyle: 'medium',
      }).format(sample);
      const expectedTime = new Intl.DateTimeFormat('en', {
        timeStyle: 'short',
      }).format(sample);

      expect(
        formatMessage('Due {when, date, short}', { when: sample }, 'en')
      ).toBe(`Due ${expectedShortDate}`);
      expect(
        formatMessage('Hạn {when, date}', { when: sample.getTime() }, 'vi')
      ).toBe(`Hạn ${expectedViDate}`);
      expect(
        formatMessage('At {when, time, short}', { when: sample }, 'en')
      ).toBe(`At ${expectedTime}`);
    });
  });

  describe('nested values', () => {
    test('formats sibling and inner placeholders inside plural branches', () => {
      const reaction =
        '{emoji}, {count, plural, one{{count} reaction} other{{count} reactions}}';
      expect(formatMessage(reaction, { emoji: '👍', count: 1 }, 'en')).toBe(
        '👍, 1 reaction'
      );
      expect(formatMessage(reaction, { emoji: '👍', count: 3 }, 'en')).toBe(
        '👍, 3 reactions'
      );
    });

    test('formats select nested inside plural branches', () => {
      const nested =
        '{count, plural, =0{No {kind, select, task{tasks} note{notes} other{items}}} =1{{actor} updated 1 {kind, select, task{task} note{note} other{item}}} other{{actor} updated {count} {kind, select, task{tasks} note{notes} other{items}}}}';

      expect(
        formatMessage(nested, { count: 0, kind: 'task', actor: 'An' }, 'en')
      ).toBe('No tasks');
      expect(
        formatMessage(nested, { count: 1, kind: 'note', actor: 'An' }, 'en')
      ).toBe('An updated 1 note');
      expect(
        formatMessage(nested, { count: 4, kind: 'other', actor: 'An' }, 'en')
      ).toBe('An updated 4 items');
    });

    test('keeps contractions intact inside and outside plural branches', () => {
      expect(
        formatMessage("You're all set, {name}", { name: 'Linh' }, 'en')
      ).toBe("You're all set, Linh");
      expect(
        formatMessage(
          "{count, plural, one{You've got 1 update} other{You've got {count} updates}}",
          { count: 2 },
          'en'
        )
      ).toBe("You've got 2 updates");
    });
  });

  describe('missing values', () => {
    test('preserves simple placeholder when parameter is absent or undefined', () => {
      expect(formatMessage('Invited by {name}', {}, 'en')).toBe(
        'Invited by {name}'
      );
      expect(
        formatMessage('Invited by {name}', { name: undefined }, 'en')
      ).toBe('Invited by {name}');
    });

    test('preserves missing inner placeholder inside a resolved plural branch', () => {
      const template =
        '{count, plural, =1{{name} sent 1 file} other{{name} sent {count} files}}';
      expect(formatMessage(template, { count: 2 }, 'en')).toBe(
        '{name} sent 2 files'
      );
    });

    test('preserves plural, select, number, and date tokens when their value is missing', () => {
      const pluralTemplate =
        '{count, plural, one{1 item} other{{count} items}}';
      const selectTemplate = '{kind, select, doc{Doc} other{Link}}';

      expect(formatMessage(pluralTemplate, {}, 'en')).toBe(pluralTemplate);
      expect(formatMessage(selectTemplate, {}, 'en')).toBe(selectTemplate);
      expect(formatMessage('Total: {amount, number}', {}, 'en')).toBe(
        'Total: {amount, number}'
      );
      expect(formatMessage('Due: {when, date, short}', {}, 'en')).toBe(
        'Due: {when, date, short}'
      );
    });
  });
});
