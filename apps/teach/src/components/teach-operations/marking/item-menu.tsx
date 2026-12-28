'use client';

import { Ellipsis } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';

export function ItemMenu({
  href,
  name,
  onDelete,
  onEdit,
}: {
  href: string;
  name: string;
  onDelete?: () => void;
  onEdit?: () => void;
}) {
  const t = useTranslations('teachMarking');
  const common = useTranslations('common');
  return (
    // Not modal: a dialog opened from an item must not inherit its lock.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={t('options_for', { name })}
          className="size-8 shrink-0 text-muted-foreground"
          size="icon"
          variant="ghost"
        >
          <Ellipsis aria-hidden className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild>
          <Link href={href}>{t('mark_class')}</Link>
        </DropdownMenuItem>
        {onEdit && (
          <DropdownMenuItem onSelect={onEdit}>
            {common('edit')}
          </DropdownMenuItem>
        )}
        {onDelete && (
          <DropdownMenuItem onSelect={onDelete} variant="destructive">
            {common('delete')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
