import { Eye } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

export async function OfficeItemHeader({
  title,
  readOnly,
  action,
}: {
  readonly title: string;
  readonly readOnly: boolean;
  /** Trailing control, such as the presenter link. */
  readonly action?: ReactNode;
}) {
  const t = await getTranslations('office-workspace.item');
  return (
    <div className="mb-3 flex min-w-0 items-center gap-2">
      <h1 className="min-w-0 truncate font-semibold text-xl">{title}</h1>
      {readOnly ? (
        <Badge variant="secondary" className="shrink-0 gap-1">
          <Eye className="size-3" aria-hidden />
          {t('read_only')}
        </Badge>
      ) : null}
      {action ? <div className="ms-auto shrink-0">{action}</div> : null}
    </div>
  );
}
