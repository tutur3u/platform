import { useQuery } from '@tanstack/react-query';
import { ListFilter, Paperclip } from '@tuturuuu/icons/lucide';
import { Fragment } from 'react';
import { PAGE_TEXT, type PageUsed as Used } from '../../chat-page/types';
import type { AskSource } from '../../generate/ask-context';
import { useI18n } from '../i18n';
import { showPeriod } from '../lib/dates';
import { collectionsQuery } from '../queries';

/** Names shown before the rest is only counted. */
const SHOWN = 3;
const LEFT = ['gone', 'organization', 'scope'] as const;

/** Under an answer: the page it was asked on, what of it was read, and how much could not be. No model writes this. */
export function PageUsed({ value, onOpen }: { value: Used; onOpen: (source: AskSource) => void }) {
  const { t, language, collectionName } = useI18n();
  const collections = useQuery(collectionsQuery).data;
  const { kind, records, total, deleted, left, period, skipped, narrowed, cut, linked = [], linkedDeleted = 0 } = value;
  const count = (n: number) => n.toLocaleString(language);
  const read = records.length + deleted;
  /** The first names, how many more there are, and how many no longer have one. */
  const names = (some: Used['records'], gone: number, isLinked: boolean) => <>
    {some.slice(0, SHOWN).map((record, index) => (
      <Fragment key={record.id}>
        {index > 0 && ', '}
        <button type="button" onClick={() => onOpen({ ...record, linked: isLinked })}>{record.title || t('records.untitled')}</button>
      </Fragment>
    ))}
    {some.length > SHOWN && `, +${count(some.length - SHOWN)}`}
    {gone > 0 && `${some.length ? ', ' : ''}${t('page.goneSince', { n: count(gone) })}`}
  </>;
  if (skipped) return <p className="chat-left-out chat-page-used"><ListFilter aria-hidden="true" /><span>{t(`page.skipped.${skipped}`)}</span></p>;
  if (kind === 'files') {
    const whole = records.filter(({ id }) => value.whole?.includes(id));
    const long = records.filter(({ id }) => value.parts?.includes(id) && !value.whole?.includes(id));
    const seen = records.filter(({ id }) => value.seen?.includes(id));
    return <p className="chat-left-out chat-page-used"><Paperclip aria-hidden="true" /><span>
      {read ? <>{t('files.used')} {names(records, deleted, false)}.</> : t('files.none')}
      {seen.length > 0 && <> {t('files.seen')} {names(seen, 0, false)}.</>}
      {whole.length > 0 && <> {t('files.whole')} {names(whole, 0, false)}.</>}
      {long.length > 0 && <> {t('files.part')} {names(long, 0, false)}.</>}
      {LEFT.map((why) => left?.[why] ? ` ${t(`page.left.${why}`, { n: count(left[why]) })}` : '')}
    </span></p>;
  }
  const dataset = collections?.find((item) => item.id === value.dataset);
  /** A dataset that is not there any more has no name. Until the datasets are known it is only called one. */
  const name = dataset ? collectionName(dataset) : t(collections ? 'page.goneDataset' : 'page.dataset');
  const place = period ? t('page.calendar', { period: showPeriod(period.from, period.to, language) }) : value.dataset === undefined ? t('page.all') : narrowed ? t('page.filtered', { name }) : name;
  return (
    <p className="chat-left-out chat-page-used" title={t('page.askedHint')}>
      <ListFilter aria-hidden="true" />
      <span>
        {kind === 'record' ? read > 0 && <>{t('page.asked')} {records.length ? names(records, 0, false) : t('page.gone')}.</>
          : <>{kind === 'dataset' || kind === 'calendar' ? `${t('page.asked')} ${place}` : t(kind === 'selected' ? 'page.askedPicked' : 'page.askedFocus', { n: count(total) })}.{read > 0 && <> {t('page.read', { n: count(read), total: count(total) })} {names(records, deleted, false)}.</>}</>}
        {linked.length + linkedDeleted > 0 && <> {t('page.linked')} {names(linked, linkedDeleted, true)}.</>}
        {cut && ` ${t('page.cut', { n: count(PAGE_TEXT) })}`}
        {!read && (kind !== 'calendar' || total > 0) && ` ${t('page.none')}`}
        {LEFT.map((why) => left?.[why] ? ` ${t(`page.left.${why}`, { n: count(left[why]) })}` : '')}
      </span>
    </p>
  );
}
