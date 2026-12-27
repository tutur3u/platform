import { Disclosure, DisclosureTitle } from '../disclosure';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import { useI18n } from '../../i18n';
import { DocumentPage } from './document-view';
import { usePlace } from './place';

/** Entries of one list that are drawn. A list of a million would keep the page busy. */
const MOST = 500;
/** Lists below this depth start closed. */
const OPEN = 2;

/** JSON as what it says: names and values, and every list and entry can be closed. */
export function JsonView({ value, name }: { value: object; name: string }) {
  const { t } = useI18n();
  const place = usePlace();
  // Another number starts all of them anew.
  const [all, setAll] = useState<{ turn: number; open?: boolean }>({ turn: 0, open: place && true });
  const turn = (open: boolean) => setAll((now) => ({ turn: now.turn + 1, open }));
  return (
    <DocumentPage name={name}>
      <div className="json-tools">
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2" onClick={() => turn(true)}>{t('preview.unfold')}</Button>
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2" onClick={() => turn(false)}>{t('preview.fold')}</Button>
      </div>
      <div key={all.turn} className="json-view"><Entries value={value} depth={0} open={all.open} /></div>
    </DocumentPage>
  );
}

function Entries({ value, depth, open }: { value: object; depth: number; open?: boolean }) {
  const { t, language } = useI18n();
  const listed = Array.isArray(value);
  const entries = Object.entries(value);
  return (
    <ul>
      {entries.slice(0, MOST).map(([key, inside]) => <li key={key}><Entry name={listed ? String(Number(key) + 1) : key} listed={listed} value={inside} depth={depth} open={open} /></li>)}
      {entries.length > MOST && <li className="json-count">{t('preview.moreItems', { n: (entries.length - MOST).toLocaleString(language) })}</li>}
    </ul>
  );
}

function Entry({ name, listed, value, depth, open }: { name: string; listed: boolean; value: unknown; depth: number; open?: boolean }) {
  const { t, language } = useI18n();
  // Opening everything stops where hardly anybody looks, and each of those opens on its own.
  const [shown, setShown] = useState(open === undefined ? depth < OPEN : open && depth < 6);
  const key = <span className={listed ? 'json-count' : 'json-key'}>{name}</span>;
  if (typeof value !== 'object' || value === null) return <p>{key} <span data-kind={value === null ? 'null' : typeof value}>{value === null ? 'null' : String(value)}</span></p>;
  const count = Object.keys(value).length;
  if (!count) return <p>{key} <span className="json-count">{Array.isArray(value) ? '[]' : '{}'}</span></p>;
  return (
    <Disclosure open={shown} onToggle={(event) => { if (event.target === event.currentTarget) setShown(event.currentTarget.open); }}>
      <DisclosureTitle>{key} <span className="json-count">{t('preview.items', { n: count.toLocaleString(language) })}</span></DisclosureTitle>
      {shown && <Entries value={value} depth={depth + 1} open={open} />}
    </Disclosure>
  );
}
