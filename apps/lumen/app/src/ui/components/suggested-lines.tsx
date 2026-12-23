import { Check, ChevronRight, Plus, Sparkles, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useId, useRef } from 'react';
import type { Draft } from '../../profile/types';
import { useI18n } from '../i18n';
import { dropsLines, newLines, withLine, withoutLine } from '../lib/line-rows';
import { nameOf, readNames } from '../lib/linked-names';
import type { ProfileFillActions } from '../routes/profile/fill-api';
import { ProfileSources } from './profile-source';
import './line-rows.css';

/** A draft of a list, one chip for each line the field does not have yet: take it, or take it away. */
export function SuggestedLines({ draft, label, current, fill, onChange }: { draft: Draft; label: string; current: string; fill: ProfileFillActions; onChange: (text: string) => void }) {
  const { t } = useI18n();
  const id = useId();
  const root = useRef<HTMLElement>(null);
  const { text, add, item } = fill.answer(draft);
  const lines = newLines(current, text);
  if (!lines.length) return null;
  const replaces = !add && dropsLines(current, text);
  const next = () => requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('[data-take]')?.focus());
  /** The last one that is answered ends the draft. */
  const take = (line: string) => { onChange(withLine(current, line)); if (lines.length === 1) fill.skip([draft.field]); else next(); };
  const refuse = (line: string) => { if (lines.length === 1) fill.skip([draft.field]); else { fill.edit(draft, withoutLine(text, line)); next(); } };
  const all = t(replaces ? 'fill.replace' : 'fill.addAll');
  return (
    <section ref={root} aria-labelledby={id} className="min-w-0 space-y-2 rounded-lg bg-muted/40 p-3 text-sm">
      <h4 id={id} className="flex flex-wrap items-center gap-x-2 font-medium text-xs"><Sparkles aria-hidden="true" className="size-3.5 shrink-0" /><span className="sr-only">{t('fill.draft', { field: label })}.</span>
        <span className="min-w-0 [overflow-wrap:anywhere]">{draft.model ? t('fill.fromModel', { model: draft.model }) : t('fill.fromData')}</span></h4>
      <ul className="suggested">
        {lines.map((line) => {
          const name = nameOf(line);
          const said = readNames(line).text.trim();
          return (
            <li key={line}><span>{name ? <><span className="font-medium">{name.shown}</span>{name.note && <span className="text-muted-foreground"> {name.note}</span>}</> : said}</span>
              <button type="button" data-take="" disabled={fill.saving} aria-label={`${t('fill.add')}: ${said}`} title={t('fill.add')} onClick={() => take(line)}><Plus aria-hidden="true" className="size-3.5" /></button>
              <button type="button" disabled={fill.saving} aria-label={`${t('fill.skip')}: ${said}`} title={t('fill.skip')} onClick={() => refuse(line)}><X aria-hidden="true" className="size-3.5" /></button></li>
          );
        })}
      </ul>
      {replaces && <p className="text-muted-foreground text-xs">{t('fill.replaces')}</p>}
      <div className="flex flex-wrap gap-1.5">
        <Button type="button" size="sm" className="h-8" disabled={fill.saving} aria-label={`${all}: ${label}`} onClick={() => fill.accept([item])}><Check aria-hidden="true" />{all}</Button>
        <Button type="button" size="sm" variant="ghost" className="h-8" disabled={fill.saving} aria-label={`${t('fill.skipAll')}: ${label}`} onClick={() => fill.skip([draft.field])}><X aria-hidden="true" />{t('fill.skipAll')}</Button>
      </div>
      {draft.sources.length > 0 && <details className="group/based"><summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-sm text-muted-foreground text-xs focus-visible:outline-2 focus-visible:outline-ring">{t('fill.based')} ({draft.sources.length})<ChevronRight aria-hidden="true" className="size-3.5 group-open/based:rotate-90" /></summary>
        <ProfileSources sources={draft.sources} disabled={fill.saving} onLeave={(key) => fill.leave(key, true)} /></details>}
    </section>
  );
}
