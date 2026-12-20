'use client';

import { createContext, useContext } from 'react';

type TranslateReport = (
  key: string,
  values?: Record<string, string | number>
) => string;

// Only the Finance satellite provides the report feature and its messages.
// Transaction forms are also rendered by apps without the reporting surface.
export const FinanceReportTranslation = createContext<TranslateReport | null>(
  null
);

export function useReportTranslation() {
  const translate = useContext(FinanceReportTranslation);
  if (!translate) throw new Error('Missing Finance report provider');
  return translate;
}
