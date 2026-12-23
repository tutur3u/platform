import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CircleCheck, FileText, FileX, Link2, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { type ReactNode, useId, useState } from 'react';
import type { DataQuestion, ImportResult, NotRead } from '../../../mind/import-result';
import { openBubble } from '../../bubble';
import { RecordLink } from '../../components/record-link';
import { Small } from '../../components/record-guidance-row';
import { useI18n } from '../../i18n';
import { closeImportResult, importResultQuery } from '../../import-api';
import { counted } from '../../lib/counted';
import { SOURCE } from '../../lib/explorer-query';
import { collectionsQuery } from '../../queries';
import { newWindowChat } from '../../window-chat';
import { useWorkAgain } from '../../work-api';
import { FINAL, ReadBar, useImportWords } from './import-parts';
import { UnreadDialog } from './unread-files';

/** Sources named in the card. The rest is counted. */
const NAMED = 2;

/** What came of the last imports, and what a person can do about it. It stays until it is closed. */
export function ImportResultCard() {
  const result = useQuery(importResultQuery).data?.result;
  return result ? <Card result={result} /> : null;
}

function Card({ result }: { result: ImportResult }) {
  const { t, number, errorMessage } = useImportWords();
  const { sources, byHand, read, notRead } = result;
  const client = useQueryClient();
  const id = useId();
  const close = useMutation({ mutationFn: closeImportResult, onSuccess: (data) => client.setQueryData(importResultQuery.queryKey, data), onError: (error) => toast.error(errorMessage(error)) });
  const unread = notRead.reduce((sum, { n }) => sum + n, 0);
  const names = sources.slice(0, NAMED).map(({ name }) => name);
  if (byHand) names.push(t('result.byHand', { n: number(byHand) }));
  const more = sources.length - NAMED;
  return (
    <section aria-labelledby={id} data-import-result="" className="min-w-0 space-y-4 rounded-xl border bg-card p-4 text-sm sm:p-5">
      <header className="flex items-start gap-3">
        <CircleCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success" />
        <div className="min-w-0 flex-1">
          <h2 id={id} className="font-semibold text-base">{t('result.title')}</h2>
          <p className="text-muted-foreground [overflow-wrap:anywhere]">{more > 0 ? t('result.and', { names: names.join(', '), n: number(more) }) : names.join(', ')}</p>
        </div>
        <Small label={t('result.close')} disabled={close.isPending} onClick={() => close.mutate()}><X aria-hidden="true" /></Small>
      </header>
      <div className="space-y-2">
        <p className="font-medium tabular-nums">{unread ? t('result.some', { read: number(read), all: number(read + unread) }) : t(counted('result.all', read), { n: number(read) })}</p>
        <ReadBar parts={{ done: read, skipped: unread }} />
      </div>
      <div className="grid gap-x-8 gap-y-4 lg:grid-cols-2">
        <Found result={result} />
        {unread > 0 && <Unread notRead={notRead} />}
      </div>
      {result.questions.length > 0 && <Questions questions={result.questions} />}
    </section>
  );
}

function Part({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  return <section aria-label={title} className="min-w-0">
    {title && <div className="flex min-h-7 items-center justify-between gap-3"><h3 className="font-medium text-muted-foreground text-xs">{title}</h3>{action}</div>}
    {children}
  </section>;
}

const Row = ({ icon, action, children }: { icon?: ReactNode; action?: ReactNode; children: ReactNode }) => <li className="flex min-h-9 items-start gap-2.5 py-1">
  {icon}<div className="min-w-0 flex-1 pt-0.5 [overflow-wrap:anywhere]">{children}</div>{action}
</li>;
const ICON = 'mt-1 size-4 shrink-0 text-muted-foreground';
const SMALL = 'h-7 shrink-0 px-2';

/** What was added and what Lumen found in it. */
function Found({ result: { sources, records, linked, suggested, cut, cutMore } }: { result: ImportResult }) {
  const { t, number } = useImportWords();
  const { collectionName } = useI18n();
  const { data: collections } = useQuery(collectionsQuery);
  const added = records.reduce((sum, { n }) => sum + n, 0);
  const places = records.length > 1 ? records.flatMap(({ collectionId, n }) => { const found = collections?.find(({ id }) => id === collectionId); return found ? [`${collectionName(found)}: ${number(n)}`] : []; }).join(', ') : '';
  return <Part><ul>
    {added > 0 && <Row icon={<FileText aria-hidden="true" className={ICON} />} action={<Button asChild size="sm" variant="ghost" className={SMALL}><Link to="/explorer" search={sources.length ? { f: { [SOURCE]: { in: sources.map(({ id }) => id) } } } : {}}>{t('result.see')}</Link></Button>}>
      {t(counted('result.records', added), { n: number(added) })}{places && <span className="block text-muted-foreground text-xs">{places}</span>}</Row>}
    {added > 0 && <Row icon={<Link2 aria-hidden="true" className={ICON} />} action={suggested > 0 && <Button asChild size="sm" variant="ghost" className={SMALL}><Link to="/graph" search={{ view: 'links', review: 'connect' }}>{t('result.look')}</Link></Button>}>
      {linked > 0 && <span className="block">{t(counted('result.linked', linked), { n: number(linked) })}</span>}
      {suggested > 0 && <span className="block">{t(counted('result.suggested', suggested), { n: number(suggested) })}</span>}
      {!linked && !suggested && t('result.noLinks')}</Row>}
    {cut.length > 0 && <Row icon={<FileX aria-hidden="true" className={ICON} />}>{t('result.cut')}
      <ul className="text-muted-foreground text-xs">{cut.map((record) => <li key={record.id}><RecordLink record={record} className="font-normal" /></li>)}{cutMore > 0 && <li>{t('result.cutMore', { n: number(cutMore) })}</li>}</ul></Row>}
  </ul></Part>;
}

/** What was not read and why, with the button that can change it where there is one. */
function Unread({ notRead }: { notRead: NotRead[] }) {
  const { t, number, why } = useImportWords();
  const again = useWorkAgain();
  const [open, setOpen] = useState(false);
  return <Part title={t('result.notRead')} action={<Button size="sm" variant="ghost" className={SMALL} onClick={() => setOpen(true)}>{t('result.files')}</Button>}>
    <ul>{notRead.map(({ reason, what, n, again: some }) => {
      const words = what ? t(`result.${what}`) : why(reason);
      return <Row key={`${reason} ${what}`} icon={<span className="min-w-8 pt-0.5 font-medium tabular-nums">{number(n)}</span>}
        action={some > 0 && !FINAL.includes(reason) && <Button size="sm" variant="outline" className={SMALL} aria-label={`${t('work.retry')}: ${words}`} disabled={again.isPending} onClick={() => again.mutate(reason)}>{t('work.retry')}</Button>}>{words}</Row>;
    })}</ul>
    <UnreadDialog open={open} onOpenChange={setOpen} />
  </Part>;
}

/** Each is written into the box of a new chat, where it can still be changed before it is sent. */
function Questions({ questions }: { questions: DataQuestion[] }) {
  const { t, number } = useImportWords();
  return <Part title={t('result.questions')}>
    <ul className="flex flex-wrap gap-2 pt-1">{questions.map(({ id, text, from }) => <li key={id} className="max-w-full">
      <Button variant="outline" size="sm" className="h-auto max-w-full flex-col items-start gap-0 whitespace-normal py-1.5 text-left" onClick={() => { newWindowChat(); openBubble(`${text}\n`); }}>
        <span className="[overflow-wrap:anywhere]">{text}</span>
        {from.length > 0 && <span className="font-normal text-muted-foreground text-xs">{t(counted('result.from', from.length), { n: number(from.length) })}</span>}
      </Button></li>)}</ul>
  </Part>;
}
