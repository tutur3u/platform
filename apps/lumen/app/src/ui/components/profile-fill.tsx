import { useQuery } from '@tanstack/react-query';
import { Check, Eye, Sparkles, Square, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { Switch } from '@tuturuuu/ui/switch';
import { useState } from 'react';
import { type FillField, fillFields, NEVER_READ, type Source } from '../../profile/types';
import { useI18n } from '../i18n';
import { collectionsQuery } from '../queries';
import type { ProfileFillActions } from '../routes/profile/fill-api';
import { useSettingsNavigation } from '../settings-navigation';
import { useRuns } from './model-runs';
import { ProfileSources } from './profile-source';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

/** Fills the whole profile, says with which model, and gathers the answers to all drafts. */
export function ProfileFillBar({ fill, label }: { fill: ProfileFillActions; label: (field: FillField) => string }) {
  const { t } = useI18n();
  const settings = useSettingsNavigation();
  const [reading, setReading] = useState(false);
  const { state, model, models } = fill;
  const runs = useRuns(...models, ...fill.offers.map((offer) => offer.model));
  const drafts = state?.drafts ?? [];
  const together = fill.all();
  const running = state?.running;
  const place = (item: typeof models[number]) => t('fill.with', { model: item.model, place: t(`find.place.${runs(item)}`, { provider: item.label }) });
  return (
    <section aria-label={t('fill.all')} className="space-y-3 border-b pb-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" disabled={!state || fill.busy} onClick={() => fill.fill([...fillFields(fill.kind)])}><Sparkles aria-hidden="true" />{t('fill.all')}</Button>
        <Button type="button" size="sm" variant="outline" disabled={!state} onClick={() => setReading(true)}><Eye aria-hidden="true" />{t('fill.read.open')}</Button>
        {model && (models.length > 1 ? (
          <Select value={`${model.provider} ${model.model}`} disabled={fill.busy} onValueChange={fill.pick}>
            <SelectTrigger className="h-8 min-w-0 max-w-full" aria-label={t('fill.model')}><SelectValue /></SelectTrigger>
            <SelectContent>{models.map((item) => <SelectItem key={`${item.provider} ${item.model}`} value={`${item.provider} ${item.model}`}>{place(item)}</SelectItem>)}</SelectContent>
          </Select>
        ) : <span className="min-w-0 text-muted-foreground text-xs [overflow-wrap:anywhere]">{place(model)}</span>)}
      </div>
      {state && !model ? <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground text-xs">{t(fill.kind === 'me' ? 'fill.noModel' : 'org.noModel')}<Button type="button" size="sm" variant="outline" className="h-7" onClick={() => settings.open('models')}>{t('fill.chooseModel')}</Button></p>
        : <p className="text-muted-foreground text-xs">{t('fill.hint')}</p>}
      {fill.offers.length > 0 && <div className="flex flex-wrap items-center gap-2 text-muted-foreground text-xs"><span>{fill.offers.some((offer) => runs(offer.model) === 'linked') ? `${t('here.place.linked')}:` : t('fill.here')}</span>
        {fill.offers.slice(0, 3).map(({ title, model: { provider, model: name } }) => <Button key={`${provider} ${name}`} type="button" size="sm" variant="outline" className="h-auto min-h-7 max-w-full whitespace-normal py-1 text-left [overflow-wrap:anywhere]" disabled={fill.busy} title={name} onClick={() => fill.pick(`${provider} ${name}`)}>{t('fill.useModel', { model: title })}</Button>)}
        {fill.offers.length > 3 && <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => settings.open('models')}>{t('fill.moreSources', { n: fill.offers.length - 3 })}</Button>}
      </div>}
      <div role="status" className="flex flex-wrap items-center gap-2 text-sm empty:hidden">
        {fill.planning ? t('fill.planning') : running ? <>
          <Sparkles aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-pulse" />{t('fill.running', { field: label(running.field), done: running.done, total: running.total })}
          <Button type="button" size="sm" variant="outline" className="h-7" onClick={fill.stop}><Square aria-hidden="true" />{t('fill.stop')}</Button>
        </> : drafts.length > 0 && <span className="font-medium">{t('fill.ready', { n: drafts.length })}</span>}
      </div>
      {!running && drafts.length > 1 && <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={fill.saving || !together.length} onClick={() => fill.accept(together)}><Check aria-hidden="true" />{t('fill.acceptAll')}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={fill.saving} onClick={() => fill.skip(drafts.map(({ field }) => field))}><X aria-hidden="true" />{t('fill.skipAll')}</Button>
        {together.length < drafts.length && <p className="basis-full text-muted-foreground text-xs">{t('fill.apart', { n: drafts.length - together.length })}</p>}
      </div>}
      <ReadingDialog open={reading} onClose={() => setReading(false)} fill={fill} />
      <AskDialog fill={fill} label={label} />
    </section>
  );
}

/** Which model elsewhere would get what. Nothing is sent before the yes. */
function AskDialog({ fill, label }: { fill: ProfileFillActions; label: (field: FillField) => string }) {
  const { t } = useI18n();
  const settings = useSettingsNavigation();
  const { asking } = fill;
  const runs = useRuns(asking?.plan.model);
  if (!asking) return null;
  const { model, fields } = asking.plan;
  const sources = [...new Map(fields.flatMap((field) => field.sources).map((source) => [source.key, source])).values()];
  const count = (kind: Source['kind']) => sources.filter((source) => source.kind === kind).length;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) fill.refuse(); }}>
      <DialogContent data-asks="" className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">{t('fill.ask.title', { model: model.model })}</DialogTitle>
          <DialogDescription>{t('fill.ask.what', { model: model.model, place: t(`find.place.${runs(model)}`, { provider: model.label }), records: count('record'), memories: count('memory'), chats: count('chat') })} {t('fill.ask.once')}</DialogDescription>
        </DialogHeader>
        {fields.map((field) => (
          <section key={field.key} className="min-w-0 space-y-1"><h3 className="font-medium text-sm">{label(field.field)}</h3>
            <ProfileSources all sources={field.sources} disabled={fill.planning} onLeave={(key) => fill.leave(key, true)} /></section>
        ))}
        <p className="text-muted-foreground text-xs">{t('fill.read.honest')}</p>
        <DialogFooter className="flex-wrap gap-2">
          <Button type="button" variant="ghost" onClick={fill.refuse}>{t('app.cancel')}</Button>
          <Button type="button" variant="outline" onClick={() => { fill.refuse(); settings.open('models'); }}>{t('fill.ask.local')}</Button>
          <Button type="button" disabled={fill.busy} onClick={fill.agree}>{t('fill.ask.send')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What may be read for the profile: chats, datasets, and single things that were left out. */
function ReadingDialog({ open, onClose, fill }: { open: boolean; onClose: () => void; fill: ProfileFillActions }) {
  const { t, collectionName } = useI18n();
  const collections = useQuery(collectionsQuery).data ?? [];
  const options = fill.state?.options;
  if (!options) return null;
  const out = new Set(options.datasets);
  const row = 'flex min-h-10 items-center justify-between gap-3 text-sm';
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('fill.read.open')}</DialogTitle>
          <DialogDescription>{t('fill.read.hint')} {t('fill.read.honest')}</DialogDescription>
        </DialogHeader>
        <div className={row}>
          <span className="min-w-0"><span className="block font-medium">{t('fill.read.chats')}</span><span className="block text-muted-foreground text-xs">{t('fill.read.chatsHint')}</span></span>
          <Switch aria-label={t('fill.read.chats')} checked={options.chats} onCheckedChange={(chats) => fill.configure({ chats })} />
        </div>
        <section className="min-w-0"><h3 className="font-medium text-sm">{t('fill.read.datasets')}</h3>
          <ul>{collections.filter((item) => !NEVER_READ.includes(item.id)).map((item) => (
            <li key={item.id} className={row}><span className="min-w-0 truncate">{collectionName(item)}</span>
              <Switch aria-label={collectionName(item)} checked={!out.has(item.id)} onCheckedChange={(on) => fill.leave(`dataset:${item.id}`, !on)} /></li>
          ))}</ul></section>
        {options.sources.length > 0 && <section className="min-w-0"><h3 className="font-medium text-sm">{t('fill.read.left')}</h3>
          <ul>{options.sources.map((source) => (
            <li key={source.key} className={row}><span className="min-w-0 truncate">{source.title || t('records.untitled')}</span>
              <Button type="button" size="sm" variant="outline" className="h-7 shrink-0" aria-label={t('fill.read.back', { title: source.title })} onClick={() => fill.leave(source.key, false)}>{t('fill.read.backShort')}</Button></li>
          ))}</ul></section>}
      </DialogContent>
    </Dialog>
  );
}
