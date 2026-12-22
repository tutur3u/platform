import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { ArrowLeft, ArrowRight, Sparkles } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import type { Comparison, Item, Suggestion } from '../../review/types';
import { api } from '../api';
import { useOpenChat } from '../chat-api';
import { explain, reviewUrl, type Review } from '../graph-review';
import { useI18n } from '../i18n';

const kinds = ['connect','duplicate','gap','verify'] as const;
type Kind = typeof kinds[number];

export function GraphReview({review,collection,names}:{review:Review;collection:string;names:Map<string,string>}) {
  const {t,errorMessage} = useI18n();
  const {report,act,busy} = review;
  const [open,setOpen] = useState(false);
  const [kind,setKind] = useState<Kind>('connect');
  const [selected,setSelected] = useState<string[]>([]);
  const [pair,setPair] = useState<string>();
  const [size,setSize] = useState(25);
  const [asking,setAsking] = useState(false);
  const chat = useOpenChat();
  const navigate = useNavigate();
  const all = report.data?.items ?? [];
  const items = all.filter(item=>item.kind===kind);
  const visible = items.slice(0,size);
  const chosen = visible.filter(i=>selected.includes(i.key)).map(i=>i.key);
  const quick = visible.filter(item=>item.strong).slice(0,50).map(i=>i.key);
  function tab(next:Kind) {
    setSelected([]);setSize(25);setKind(next);setPair(undefined);
  }
  function run(action:'apply'|'dismiss',keys:string[]) {
    act({action,keys},()=>setSelected([]));
  }
  async function ask(item:Suggestion) {
    setAsking(true);
    const ids = item.right ? [item.left.id,item.right.id] : [item.left.id];
    try {
      const prompt = item.right ? t('review.askPair',{label:item.link?.label ? '“'+item.link.label+'”':''}) : t('review.askGap');
      await chat({kind:'records',ids},undefined,prompt);
      setOpen(false);
    } catch(error) { toast.error(errorMessage(error)); }
    finally {setAsking(false);}
  }
  const record = (item:Item) => (
    <button className="min-w-0 text-left hover:underline" type="button" title={item.title}
      onClick={()=>void navigate({to:'/c/$collectionId',params:{collectionId:item.collectionId},search:{record:item.id}})}>
      <span className="block truncate font-medium">{item.title || t('records.untitled')}</span>
      <span className="block truncate text-muted-foreground text-xs">{names.get(item.collectionId)}</span>
    </button>
  );
  return <Dialog open={open} onOpenChange={setOpen}>
    <Button size="sm" onClick={()=>{tab(all[0]?.kind ?? 'connect');setOpen(true);}}>
      <Sparkles />{t('review.review')}{report.data && <span className="rounded bg-background/20 px-1.5 tabular-nums">{all.length}</span>}
    </Button>
    <DialogContent className="flex h-[min(85dvh,720px)] min-w-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
      <div className="space-y-1 px-5 pt-5 pr-10 pb-3">
        <DialogTitle>{t('review.reviewHeader')}</DialogTitle>
        <DialogDescription>{t('review.hint')}</DialogDescription>
        <div className="text-muted-foreground text-xs" role="status">{report.data && t('review.scanned',{n:report.data.scanned})} {report.data?.truncated && t('review.partial')}</div>
      </div>
      {report.isError ? <div className="p-5" role="alert">{errorMessage(report.error)} <Button onClick={()=>void report.refetch()}>{t('app.retry')}</Button></div>
      : report.isPending ? <p className="p-5">{t('review.pending')}</p>
      : pair ? <Compare key={pair} id={pair} review={review} collection={collection} back={()=>setPair(undefined)}/> : <>
        <div className="flex flex-wrap gap-1 border-b px-4 pb-3">
          {kinds.map(k=><Button key={k} size="sm" aria-pressed={kind===k} variant={kind===k?'secondary':'ghost'} onClick={()=>tab(k)}>
            {t(`review.${k}`)} <span className="text-muted-foreground tabular-nums">{all.filter(i=>i.kind===k).length}</span>
          </Button>)}
        </div>
        <div key={kind} className="min-h-0 flex-1 divide-y overflow-y-auto px-5">
          {!items.length && <p className="py-14 text-center text-muted-foreground text-sm">{t('review.none')}</p>}
          {visible.map(item=><div key={item.key} className="flex items-start gap-3 py-4 text-sm">
            <input type="checkbox" className="mt-1 size-4 shrink-0 accent-primary" checked={chosen.includes(item.key)}
              aria-label={[item.left.title,item.right?.title].filter(Boolean).join(' · ')||t('records.untitled')}
              disabled={busy || (chosen.length>=50&&!chosen.includes(item.key))}
              onChange={e=>setSelected(e.target.checked?[...chosen,item.key]:chosen.filter(key=>key!==item.key))}/>
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex items-center gap-3">{record(item.left)}
                {item.right && <><ArrowRight aria-hidden="true" className="size-3 shrink-0 text-muted-foreground"/>{record(item.right)}</>}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-xs">
                {item.strong && <strong className="text-primary">{t('review.strong')}</strong>}
                {item.link?.label && <span className="break-all">{item.link.label}</span>}
                {[...new Set(item.evidence.map(f=>explain(f,t)))].map(e=><span className="rounded bg-muted px-1.5 py-0.5" key={e}>{e}</span>)}
              </div>
              <div className="flex flex-wrap gap-1">
                {kind==='connect' && <Button size="sm" variant="outline" disabled={busy} onClick={()=>run('apply',[item.key])}>{t('review.save')}</Button>}
                {kind==='duplicate' && <Button size="sm" variant="outline" onClick={()=>setPair(item.key)}>{t('review.compare')}</Button>}
                <Button size="sm" variant="ghost" disabled={asking} onClick={()=>void ask(item)}>{t('review.ask')}</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={()=>run('dismiss',[item.key])}>{t('review.skip')}</Button>
              </div>
            </div>
          </div>)}
          {size<items.length && <Button className="my-3 w-full" variant="outline" onClick={()=>setSize(size+25)}>{t('review.more')}</Button>}
        </div>
        <footer className="flex flex-wrap items-center justify-end gap-2 border-t p-3">
          <Button className="mr-auto" size="sm" variant="ghost" disabled={!visible.length || busy}
            onClick={()=>setSelected(chosen.length?[]:visible.slice(0,50).map(i=>i.key))}>{t(chosen.length?'review.clear':'review.choose')}</Button>
          {chosen.length>0 && <Button size="sm" disabled={busy} variant="outline" onClick={()=>run('dismiss',chosen)}>{t('review.hide',{n:chosen.length})}</Button>}
          {kind==='connect' && (chosen.length>0 || quick.length>0) && <Button size="sm" disabled={busy} onClick={()=>run('apply',chosen.length?chosen:quick)}>
            {chosen.length?t('review.apply',{n:chosen.length}):t('review.quick',{n:quick.length})}
          </Button>}
        </footer>
      </>}
    </DialogContent>
  </Dialog>;
}

function Compare({id,collection,review,back}:{id:string;collection:string;review:Review;back:()=>void}) {
  const {t,errorMessage} = useI18n();
  const [keep,setKeep] = useState<'left'|'right'>('left');
  const [copy,setCopy] = useState<string[]>([]);
  const diff = useQuery({queryKey:['graph','compare',collection,id],queryFn:()=>api<Comparison>(reviewUrl(collection,id)),retry:false});
  const source = keep==='left'?'right':'left';
  const active = copy.filter(k=>diff.data?.fields.some(f=>f.key===k && f.canCopy && f[source]));
  return <div className="flex min-h-0 flex-1 flex-col gap-3 border-t p-5 text-sm">
    <Button size="sm" variant="ghost" className="self-start" onClick={back}><ArrowLeft/>{t('review.exit')}</Button>
    <p>{t('review.both')}</p>
    {diff.isError?<p role="alert">{errorMessage(diff.error)}</p>: diff.isPending?<p>{t('review.pending')}</p>:<>
      <div className="flex flex-wrap items-center gap-2">{t('review.keep')}
        {(['left','right'] as const).map(side=><Button key={side} size="sm" aria-pressed={keep===side} variant={keep===side?'default':'outline'}
          onClick={()=>{setKeep(side);setCopy([]);}}>{t(`review.${side}`)}</Button>)}
      </div>
      <div className="min-h-0 flex-1 divide-y overflow-y-auto">
        {!diff.data.fields.length && <p>{t('review.same')}</p>}
        {diff.data.fields.map(f=><label key={f.key} className="block space-y-2 py-3">
          <span className="flex items-center gap-2 font-medium"><input type="checkbox" disabled={!f.canCopy || !f[source]}
            checked={active.includes(f.key)} onChange={e=>setCopy(e.target.checked?[...active,f.key]:active.filter(k=>k!==f.key))}/>{f.name}</span>
          <span className="grid grid-cols-2 gap-3">{(['left','right'] as const).map(side=><span key={side} className="whitespace-pre-wrap break-words rounded-lg bg-muted p-3">{f[side] || '—'}</span>)}</span>
        </label>)}
      </div>
      <Button disabled={!active.length || review.busy} onClick={()=>review.act({action:'consolidate',keys:[id],copy:active,keep},back)}>{t('review.copy',{n:active.length})}</Button>
    </>}
  </div>;
}
