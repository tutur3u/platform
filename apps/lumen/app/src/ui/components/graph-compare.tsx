import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { useState } from 'react';
import type { Comparison } from '../../review/types';
import { api } from '../api';
import { reviewUrl, type Review } from '../graph-review';
import { useI18n } from '../i18n';
import { Loading } from './loading';

/** Two records with one title, side by side, to copy chosen fields from one into the other. */
export function Compare({id,collection,review,back}:{id:string;collection:string;review:Review;back:()=>void}) {
  const {t,errorMessage} = useI18n();
  const [keep,setKeep] = useState<'left'|'right'>('left');
  const [copy,setCopy] = useState<string[]>([]);
  const diff = useQuery({queryKey:['graph','compare',collection,id],queryFn:()=>api<Comparison>(reviewUrl(collection,id)),retry:false});
  const source = keep==='left'?'right':'left';
  const active = copy.filter(k=>diff.data?.fields.some(f=>f.key===k && f.canCopy && f[source]));
  return <div className="flex min-h-0 flex-1 flex-col gap-3 rounded-lg border bg-card p-4 text-sm">
    <Button size="sm" variant="ghost" className="self-start" onClick={back}><ArrowLeft/>{t('review.exit')}</Button>
    <p>{t('review.both')}</p>
    {diff.isError?<p role="alert">{errorMessage(diff.error)}</p>: diff.isPending?<Loading srLabel={t('review.pending')}/>:<>
      <div className="flex flex-wrap items-center gap-2">{t('review.keep')}
        {(['left','right'] as const).map(side=><Button key={side} size="sm" aria-pressed={keep===side} variant={keep===side?'default':'outline'}
          onClick={()=>{setKeep(side);setCopy([]);}}>{t(`review.${side}`)}</Button>)}
      </div>
      <div className="min-h-0 flex-1 divide-y overflow-y-auto">
        {!diff.data.fields.length && <p>{t('review.same')}</p>}
        {diff.data.fields.map(f=><label key={f.key} className="block space-y-2 py-3">
          <span className="flex items-center gap-2 font-medium"><Checkbox disabled={!f.canCopy || !f[source]}
            checked={active.includes(f.key)} onCheckedChange={on=>setCopy(on===true?[...active,f.key]:active.filter(k=>k!==f.key))}/>{f.name}</span>
          <span className="grid grid-cols-2 gap-3">{(['left','right'] as const).map(side=><span key={side} className="whitespace-pre-wrap break-words rounded-lg bg-muted p-3">{f[side] || '—'}</span>)}</span>
        </label>)}
      </div>
      <Button disabled={!active.length || review.busy} onClick={()=>review.act({action:'consolidate',keys:[id],copy:active,keep},back)}>{t('review.copy',{n:active.length})}</Button>
    </>}
  </div>;
}
