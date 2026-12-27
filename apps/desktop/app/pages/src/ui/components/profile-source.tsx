import { Brain, EyeOff, MessageSquare, PenLine } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import type { Source } from '../../profile/types';
import { useI18n } from '../i18n';
import { DateText } from './date-text';
import { RecordLink } from './record-link';

const FIRST = 3;
const ICONS = { memory: Brain, chat: MessageSquare, written: PenLine } as const;

/** What a text rests on, with its date, and a way to leave each one out. */
export function ProfileSources({ sources, all: open = false, disabled, onLeave }: { sources: Source[]; all?: boolean; disabled?: boolean; onLeave: (key: string) => void }) {
  const { t } = useI18n();
  const [all, setAll] = useState(open);
  const name = (source: Source) => source.kind === 'written' ? t('fill.written') : source.title || t('records.untitled');
  return (
    <div className="space-y-1">
      <ul className="space-y-0.5 text-xs">
        {(all ? sources : sources.slice(0, FIRST)).map((source) => {
          const Icon = source.kind === 'record' ? null : ICONS[source.kind];
          return (
            <li key={source.key} className="flex min-h-7 min-w-0 items-center gap-2">
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                {source.record ? <RecordLink record={source.record} />
                  : <>{Icon && <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />}<span className="truncate" title={name(source)}>{source.kind === 'memory' || source.kind === 'chat' ? `${t(`fill.kind.${source.kind}`)}: ` : ''}{name(source)}</span></>}
              </span>
              {source.date !== null && <DateText value={source.date} relative={false} className="shrink-0 text-muted-foreground" />}
              {source.kind !== 'written' && <Button type="button" size="icon" variant="ghost" className="size-7 shrink-0" disabled={disabled} aria-label={t('fill.leave', { title: name(source) })} title={t('fill.leaveShort')}
                onClick={() => onLeave(source.key)}><EyeOff aria-hidden="true" className="size-3.5" /></Button>}
            </li>
          );
        })}
      </ul>
      {!all && sources.length > FIRST && <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setAll(true)}>{t('fill.moreSources', { n: sources.length - FIRST })}</Button>}
    </div>
  );
}
