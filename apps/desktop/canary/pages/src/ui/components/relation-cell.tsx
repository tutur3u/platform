import { X } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Popover, PopoverAnchor, PopoverContent } from '@tuturuuu/ui/popover';
import { useState } from 'react';
import { misfit, relationIds } from '../../domain/fields';
import { useI18n } from '../i18n';
import type { Field, RecordValue } from '../types';
import { RecordSearch } from './record-search';
import { RelationChips, useTitleMap } from './relation-input';

/** Links picked right in the table. Closing the list saves them, with Escape too, so the keyboard alone is enough. They can be taken back from the message. */
export function RelationCell({ field, label, value, onDone }: { field: Field; label: string; value: RecordValue; onDone: (value: RecordValue) => void }) {
  const { t } = useI18n();
  const titles = useTitleMap(field.target);
  // Words from before the field was a link are no record. They stay until one is chosen.
  const odd = misfit(field, value);
  const [ids, setIds] = useState(() => odd ? [] : relationIds(value));
  const [typed, setTyped] = useState('');
  const text = (list: string[]) => list.join(',') || null;
  const toggle = (id: string) => setIds((now) => now.includes(id) ? now.filter((item) => item !== id) : [...now, id]);
  return (
    <Popover open onOpenChange={(open) => { if (!open) onDone(odd && !ids.length ? value : text(ids)); }}>
      <PopoverAnchor asChild><div className="min-h-6 leading-6"><RelationChips field={field} value={text(ids)} /></div></PopoverAnchor>
      <PopoverContent align="start" aria-label={label} className="w-72 p-0">
        {odd && !ids.length && <p className="border-b p-2 text-muted-foreground text-sm wrap-anywhere">{t('records.misfit', { value: String(value) })}</p>}
        {ids.length > 0 && (
          <div className="flex flex-wrap gap-1.5 border-b p-2">
            {ids.map((id) => {
              const name = titles.get(id) || t('records.untitled');
              return (
                <Badge key={id} variant="secondary" className="max-w-full gap-1 pr-1"><span className="truncate">{name}</span>
                  <button type="button" className="rounded-sm p-0.5 hover:bg-foreground/10" aria-label={t('links.remove', { name })} onClick={() => toggle(id)}><X className="size-3" aria-hidden="true" /></button>
                </Badge>
              );
            })}
          </div>
        )}
        <RecordSearch label={t('links.search')} target={field.target} chosen={ids} typed={typed} onTyped={setTyped}
          onPick={(item) => { toggle(item.id); setTyped(''); }} onUndone={(id) => setIds((now) => now.filter((item) => item !== id))} />
      </PopoverContent>
    </Popover>
  );
}
