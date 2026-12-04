'use client';

import { useTranslations } from 'next-intl';
import type { ComponentProps } from 'react';
import { DialogContent } from '../dialog';

export function LocalizedDialogContent(
  props: ComponentProps<typeof DialogContent>
) {
  const t = useTranslations('common');
  return <DialogContent closeLabel={t('close')} {...props} />;
}
