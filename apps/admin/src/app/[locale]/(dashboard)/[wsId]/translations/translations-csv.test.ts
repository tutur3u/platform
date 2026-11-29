import { describe, expect, it } from 'vitest';
import { translationsCsvBlob, translationsToCsv } from './translations-csv';

describe('translations CSV export', () => {
  it('escapes formula-leading messages, including multi-line ones', async () => {
    const csv = translationsToCsv([
      {
        key: 'common.link',
        enValue: '=HYPERLINK("https://attacker.example","Open")',
        viValue: '+1+cmd|calc\nhai dòng',
        status: 'complete',
      },
      {
        key: 'common.save',
        enValue: 'Save - now',
        viValue: null,
        status: 'missing-vi',
      },
    ]);

    expect(csv.split('\n')).toEqual([
      '"Key","English","Vietnamese","Status"',
      `"common.link","'=HYPERLINK(""https://attacker.example"",""Open"")","'+1+cmd|calc`,
      'hai dòng","complete"',
      '"common.save","Save - now","","missing-vi"',
    ]);
    expect(translationsCsvBlob([]).type).toBe('text/csv;charset=utf-8;');
  });
});
