import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowUpRight, Compass } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@tuturuuu/ui/dialog';
import { useRef, useState } from 'react';
import type { TourStop } from '../../questions/types';
import { useI18n } from '../i18n';
import { tourQuery } from '../mind-api';
import { collectionsQuery } from '../queries';
import { CollectionIcon } from './collection-icon';
import { QuestionReason } from './data-questions';
import { Loading } from './loading';

/** Leads through the data: first what is there, then one thing that stands out at a time, with its lines and a question to go on with. */
export function ExploreTour({ collections, onChoose }: { collections?: string[]; onChoose: (text: string) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const chosen = useRef<string>(undefined);
  return (
    <Dialog open={open} onOpenChange={(now) => { if (now) chosen.current = undefined; setOpen(now); }}>
      <DialogTrigger asChild><Button type="button" size="sm" variant="outline" className="h-8"><Compass aria-hidden="true" />{t('tour.open')}</Button></DialogTrigger>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-xl" onCloseAutoFocus={(event) => {
        // The box the question goes to takes the focus, and not the button that opened this.
        if (chosen.current === undefined) return;
        event.preventDefault();
        onChoose(chosen.current);
      }}>
        <Steps collections={collections} onClose={() => setOpen(false)} onAsk={(text) => { chosen.current = text; setOpen(false); }} />
      </DialogContent>
    </Dialog>
  );
}

function Steps({ collections, onClose, onAsk }: { collections?: string[]; onClose: () => void; onAsk: (text: string) => void }) {
  const { t, language, errorMessage } = useI18n();
  const { data: stops = [], isPending, error } = useQuery(tourQuery(language, collections));
  const [step, setStep] = useState(0);
  const next = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // Records can be erased while this is open. Then there are fewer stops.
  const at = Math.min(step, stops.length);
  const stop = stops[at - 1];
  const last = at === stops.length;
  const go = (to: number) => {
    setStep(to);
    if (body.current) body.current.scrollTop = 0;
    // "Back" can't be pressed on the first step and would drop the focus.
    if (to === 0) next.current?.focus();
  };
  return <>
    <DialogHeader>
      <DialogTitle>{t('tour.title')}</DialogTitle>
      <DialogDescription>{stops.length > 0 ? t('tour.step', { n: at + 1, all: stops.length + 1 }) : t('tour.local')}</DialogDescription>
    </DialogHeader>
    <div ref={body} aria-live="polite" data-tour-step={at} className="min-h-0 flex-1 overflow-y-auto text-sm">
      {stop ? <Stop key={stop.question.id} stop={stop} onAsk={onAsk} onLeave={onClose} /> : <div className="space-y-3">
        <h3 className="font-medium text-base">{t('tour.there')}</h3>
        <Datasets ids={collections} />
        {isPending ? <Loading live={false} /> : error ? <p className="text-destructive">{errorMessage(error)}</p>
          : <p className="text-muted-foreground">{stops.length > 1 ? t('tour.found.other', { n: stops.length }) : stops.length ? t('tour.found.one') : t('tour.found.none')}{stops.length > 0 && <> {t('tour.local')}</>}</p>}
      </div>}
    </div>
    <DialogFooter className="flex-row justify-between sm:justify-between">
      <Button type="button" variant="outline" disabled={at === 0} onClick={() => go(at - 1)}>{t('guide.back')}</Button>
      <Button ref={next} type="button" variant={stop ? 'outline' : 'default'} disabled={isPending} onClick={() => last ? onClose() : go(at + 1)}>{t(last ? 'app.close' : 'guide.next')}</Button>
    </DialogFooter>
  </>;
}

/** What the questions can draw on, the largest first. */
function Datasets({ ids }: { ids?: string[] }) {
  const { language, collectionName } = useI18n();
  const { data = [] } = useQuery(collectionsQuery);
  const filled = data.filter((item) => item.count > 0 && (!ids || ids.includes(item.id))).sort((a, b) => b.count - a.count);
  return <ul className="divide-y rounded-lg border">{filled.map((item) => <li key={item.id} className="flex items-center gap-2 px-3 py-2">
    <CollectionIcon collection={item} className="size-4 shrink-0 text-muted-foreground" />
    <span className="min-w-0 flex-1 truncate">{collectionName(item)}</span>
    <span className="text-muted-foreground tabular-nums">{new Intl.NumberFormat(language).format(item.count)}</span>
  </li>)}</ul>;
}

function Stop({ stop: { kind, question, lines }, onAsk, onLeave }: { stop: TourStop; onAsk: (text: string) => void; onLeave: () => void }) {
  const { t } = useI18n();
  return <div className="space-y-4">
    <div className="space-y-1">
      <p className="text-muted-foreground text-xs">{t(`tour.kind.${kind}`)}</p>
      <h3 className="font-medium text-base [overflow-wrap:anywhere]">{question.text}</h3>
      <p className="text-muted-foreground text-xs [overflow-wrap:anywhere]"><QuestionReason question={question} /></p>
    </div>
    {lines.length > 0 && <div className="space-y-2">
      <h4 className="font-medium text-muted-foreground text-xs">{t('tour.lines')}</h4>
      <ul className="space-y-2">{lines.map(({ record, collection, title, text }) => <li key={`${record}:${text}`} className="border-l-2 pl-3">
        {text !== title && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>}
        <Link to="/c/$collectionId" params={{ collectionId: collection }} search={{ record }} onClick={onLeave}
          className="inline-flex max-w-full items-center gap-1 text-muted-foreground text-xs underline-offset-2 hover:text-foreground hover:underline">
          <span className="truncate">{title || t('records.untitled')}</span><ArrowUpRight aria-hidden="true" className="size-3 shrink-0" />
        </Link>
      </li>)}</ul>
    </div>}
    <Button type="button" onClick={() => onAsk(question.text)}>{t('tour.ask')}</Button>
  </div>;
}
