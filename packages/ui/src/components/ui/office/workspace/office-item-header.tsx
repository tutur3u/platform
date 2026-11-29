'use client';

import { Eye } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Badge } from '../../badge';

export function OfficeItemHeader({
  title,
  readOnly,
  action,
}: {
  readonly title: string;
  readonly readOnly: boolean;
  /** Trailing control, such as the presenter link. */
  readonly action?: ReactNode;
}) {
  const t = useTranslations('office-workspace.item');
  return (
    <div className="mb-3 flex min-w-0 items-center gap-2">
      <h1 className="min-w-0 truncate font-semibold text-xl">{title}</h1>
      {readOnly ? (
        // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
        <Badge variant="secondary" className="shrink-0 gap-1">
          <Eye className="size-3" aria-hidden />
          {t('read_only')}
        </Badge>
      ) : null}
      {action ? <div className="ms-auto shrink-0">{action}</div> : null}
    </div>
  );
}
