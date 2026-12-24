import { ChevronsUpDown } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { useState } from 'react';
import { useI18n } from '../i18n';
import type { LinkedRecord } from '../types';
import { RecordSearch } from './record-search';

/** One record of any dataset, found by its name. */
export function RecordPicker({ id, value, exclude, start = '', onPick, onUndone }: {
  id: string; value?: LinkedRecord; exclude?: string;
  /** What is searched for to begin with. */
  start?: string; onPick: (record: LinkedRecord) => void; onUndone?: (id: string) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(start);
  const title = value && (value.title || t('records.untitled'));
  return (
    // Over a dialog the list only scrolls when it is modal itself.
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" className="w-full min-w-0 justify-between font-normal" title={title}>
          <span className={title ? 'truncate' : 'truncate text-muted-foreground'}>{title ?? t('new.choose')}</span>
          <ChevronsUpDown aria-hidden="true" className="shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-64 p-0">
        <RecordSearch label={t('relationships.search')} exclude={exclude} typed={typed} onTyped={setTyped} onUndone={onUndone}
          onPick={(item) => { onPick(item); setOpen(false); setTyped(''); }} />
      </PopoverContent>
    </Popover>
  );
}
