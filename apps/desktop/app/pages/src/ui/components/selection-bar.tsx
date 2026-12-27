import {
  ArrowRightLeft,
  Copy,
  CopyPlus,
  Download,
  MessageSquareText,
  Sparkles,
  Tag,
  Trash2,
  X,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './single-line-menu';
import { Input } from '@tuturuuu/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { type FormEvent, type ReactNode, useState } from 'react';
import { useI18n } from '../i18n';
import type { CopyFormat } from '../lib/records';

/** Actions on the selected rows, floating at the bottom while any are selected. */
export function SelectionBar({
  count,
  canTag,
  onClear,
  onDelete,
  onCopy,
  onExport,
  onTag,
  onConvert,
  onDuplicate,
  onAsk,
  onMoreLike,
  graph,
}: {
  /** How many records are selected. The bar shows while there are any. */
  count: number;
  /** Whether any of them has a field for tags. */
  canTag: boolean;
  onClear: () => void;
  onDelete: () => void;
  onCopy: (format: CopyFormat) => void;
  onExport: (format: 'csv' | 'json') => void;
  onTag: (tag: string) => void;
  /** Absent where the records can be of several collections. */
  onConvert?: () => void;
  onDuplicate: () => void;
  onAsk: () => void;
  onMoreLike?: () => void;
  /** Shows the selection in Graph. Absent while Graph cannot open on records. */
  graph?: ReactNode;
}) {
  const { t } = useI18n();
  const [tag, setTag] = useState('');
  if (!count) return null;

  const addTag = (event: FormEvent) => {
    event.preventDefault();
    if (tag.trim()) onTag(tag.trim());
    setTag('');
  };

  return (
    <div
      role="toolbar"
      aria-label={t('selection.toolbar')}
      className="selection-bar fixed inset-x-0 bottom-4 z-40 mx-auto flex w-fit max-w-[calc(100vw-2rem)] flex-wrap items-center gap-1 rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-lg"
    >
      <span className="px-2 font-medium text-sm tabular-nums">{t('selection.count', { n: count })}</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost">
            <Copy aria-hidden="true" />
            {t('selection.copy')}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => onCopy('markdown')}>Markdown</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onCopy('json')}>JSON</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onCopy('text')}>{t('records.plainText')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost">
            <Download aria-hidden="true" />
            {t('records.export')}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => onExport('csv')}>CSV</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onExport('json')}>JSON</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {canTag && (
        <Popover>
          <PopoverTrigger asChild>
            <Button size="sm" variant="ghost">
              <Tag aria-hidden="true" />
              {t('selection.tag')}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-64">
            <form onSubmit={addTag} className="flex gap-2">
              <Input
                autoFocus
                value={tag}
                maxLength={60}
                aria-label={t('selection.tagName')}
                placeholder={t('selection.tagName')}
                onChange={(event) => setTag(event.target.value)}
              />
              <Button type="submit" size="sm" disabled={!tag.trim()}>
                {t('selection.add')}
              </Button>
            </form>
          </PopoverContent>
        </Popover>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="ghost">
            <Sparkles aria-hidden="true" />
            {t('selection.more')}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {onMoreLike && <DropdownMenuItem onSelect={onMoreLike}>
            <Sparkles />
            {t('records.moreLikeThis')}
          </DropdownMenuItem>}
          <DropdownMenuItem onSelect={onAsk}>
            <MessageSquareText />
            {t('ask.aboutSelection')}
          </DropdownMenuItem>
          {onConvert && <DropdownMenuItem onSelect={onConvert}>
            <ArrowRightLeft />
            {t('records.convert')}
          </DropdownMenuItem>}
          <DropdownMenuItem onSelect={onDuplicate}>
            <CopyPlus />
            {t('records.duplicate')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {graph}
      <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={onDelete}>
        <Trash2 aria-hidden="true" />
        {t('app.delete')}
      </Button>
      <Button size="icon" variant="ghost" className="size-8" aria-label={t('selection.clear')} onClick={onClear}>
        <X />
      </Button>
    </div>
  );
}
