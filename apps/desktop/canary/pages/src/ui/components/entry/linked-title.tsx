import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { linksQuery } from '../../queries';
import { useEntryPlace } from './context';

/** The record an entry names in its text, once it is known. */
export function useLinked(title: string) {
  const { entry } = useEntryPlace();
  const links = useQuery({ ...linksQuery(entry ?? ''), enabled: Boolean(entry) }).data?.outgoing ?? [];
  return links.find((link) => link.kind === 'wikilink' && link.label.toLowerCase() === title.toLowerCase())?.record;
}

/** The words of a link in a text. They open the record when there is one, and are only words when there is none. */
export function LinkedTitle({ title, children }: { title: string; children: ReactNode }) {
  const { entry } = useEntryPlace();
  return entry ? <Found title={title}>{children}</Found> : <span className="lumen-wikilink">{children}</span>;
}

function Found({ title, children }: { title: string; children: ReactNode }) {
  const record = useLinked(title);
  return record ? <Link to="/c/$collectionId" params={{ collectionId: record.collectionId }} search={{ record: record.id }} className="lumen-wikilink">{children}</Link>
    : <span className="lumen-wikilink">{children}</span>;
}
