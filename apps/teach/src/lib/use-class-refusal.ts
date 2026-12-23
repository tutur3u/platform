'use client';

import { useTranslations } from 'next-intl';

/** Explains a refusal of `requireClassScope`. Null for any other error. */
export function useClassRefusal() {
  const t = useTranslations('class-scope');

  return (error: unknown) => {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 'CLASS_NOT_MANAGED') return t('not_managed');
    if (code === 'USED_IN_OTHER_CLASS') return t('used_elsewhere');
    return null;
  };
}
