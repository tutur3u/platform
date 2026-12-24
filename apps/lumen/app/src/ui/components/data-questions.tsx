import { useQuery } from '@tanstack/react-query';
import { X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DataQuestion } from '../../questions/types';
import { useI18n } from '../i18n';
import { dataQuestionsQuery, useRemoveQuestion } from '../mind-api';

const NAMED = 2;

/** Why Lumen suggests a question: how many files stand behind it and what they are called. */
export function QuestionReason({ question: { from, names, files, part, worded } }: { question: DataQuestion }) {
  const { t, language } = useI18n();
  const number = (n: number) => new Intl.NumberFormat(language).format(n);
  const shown = names.slice(0, NAMED);
  const more = from.length - shown.length;
  const list = more > 0 ? t('ask.data.fromMore', { names: shown.join(', '), n: number(more) }) : new Intl.ListFormat(language, { type: 'conjunction' }).format(shown);
  const one = from.length === 1;
  return <>{t(files ? one ? 'ask.data.from.one' : 'ask.data.from.other' : one ? 'ask.data.from.record' : 'ask.data.from.records', { n: number(from.length), names: list })}{part && <>. {t('ask.data.part')}</>}{worded && <> · {t('ask.data.byModel')}</>}</>;
}

/** What Lumen would ask about these records. Empty when nothing stands out or nothing was looked for yet, and undefined until that is known. */
export function useDataQuestions(collections: string[] | undefined, enabled = true) {
  const { language } = useI18n();
  const { data, isError } = useQuery({ ...dataQuestionsQuery(language, collections), enabled });
  // What was read for another chat is still there while this one asks for none.
  return !enabled || (isError && !data) ? [] : data;
}

/** Takes one away, beside it in the corner. */
export function RemoveQuestion({ question: { id, text }, className }: { question: DataQuestion; className?: string }) {
  const { t } = useI18n();
  const remove = useRemoveQuestion();
  return <Button type="button" size="icon" variant="ghost" data-remove-question="" className={cn('absolute size-7 text-muted-foreground', className)} aria-label={`${t('ask.data.remove')}: ${text}`} title={t('ask.data.remove')}
    disabled={remove.isPending} onClick={() => remove.mutate({ id })}><X aria-hidden="true" /></Button>;
}

/** A question to start with. One made from the records says on request which they are, and can be taken away. */
export interface Ask { key: string; text: string; /** Its language, when that is not the one of the interface. */ spoken?: 'en' | 'vi'; question?: DataQuestion }
const LINES = 3;

/** Those that stand whole where the list is, in their order: on two lines, or on one. Before anything is painted, a longer one gives its place to the next. */
function useWhole(asks: Ask[], oneLine: boolean) {
  const room = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState<{ width: number; texts: string[] }>({ width: 0, texts: [] });
  const [, setWidth] = useState(0);
  const shown = asks.filter(({ text }) => !long.texts.includes(text)).slice(0, LINES);
  useEffect(() => {
    if (!room.current) return;
    const watch = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    watch.observe(room.current);
    return () => watch.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (!room.current) return;
    const width = room.current.clientWidth;
    // With another width every one gets its chance again.
    if (width !== long.width) { setLong({ width, texts: [] }); return; }
    const more = [...room.current.querySelectorAll<HTMLElement>('li > button:first-child > span')]
      .flatMap((line, at) => line.scrollHeight > line.clientHeight + 1 || (oneLine && line.offsetHeight > 1.5 * Number.parseFloat(getComputedStyle(line).lineHeight)) ? shown[at]?.text ?? [] : []);
    if (more.length) setLong({ width, texts: [...long.texts, ...more] });
  });
  return { room, shown };
}

/** At most three, one short line each. Their room is there before they are, so nothing moves when they come. None is cut off, and with `oneLine` none needs a second line. */
export function AskLines({ label, asks, oneLine = false, onChoose }: { label: string; asks: Ask[]; oneLine?: boolean; onChoose: (text: string) => void }) {
  const { room, shown } = useWhole(asks, oneLine);
  const line = ({ text, spoken }: Ask) => <button type="button" lang={spoken} onClick={() => onChoose(text)}><span>{text}</span></button>;
  return <div ref={room} className="chat-asks">
    {shown.length > 0 && <ul aria-label={label}>{shown.map((ask) => <li key={ask.key}>
      {ask.question ? <><Tooltip><TooltipTrigger asChild>{line(ask)}</TooltipTrigger><TooltipContent className="max-w-80 [overflow-wrap:anywhere]"><QuestionReason question={ask.question} /></TooltipContent></Tooltip>
        <RemoveQuestion question={ask.question} className="chat-ask-remove" /></> : line(ask)}
    </li>)}</ul>}
  </div>;
}
