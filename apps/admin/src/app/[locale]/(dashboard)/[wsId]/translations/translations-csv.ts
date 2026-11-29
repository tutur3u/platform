import { matrixToSafeCsv } from '@tuturuuu/utils/csv-safe';

export interface FlatTranslation {
  key: string;
  enValue: string | null;
  viValue: string | null;
  status: 'complete' | 'missing-vi' | 'missing-en';
}

/** Translation rows as CSV, with formula-leading message text escaped. */
export function translationsToCsv(translations: readonly FlatTranslation[]) {
  return matrixToSafeCsv(
    [
      ['Key', 'English', 'Vietnamese', 'Status'],
      ...translations.map((t) => [
        t.key,
        t.enValue || '',
        t.viValue || '',
        t.status,
      ]),
    ],
    { newline: '\n', quoteAll: true }
  );
}

export function translationsCsvBlob(translations: readonly FlatTranslation[]) {
  return new Blob([translationsToCsv(translations)], {
    type: 'text/csv;charset=utf-8;',
  });
}
