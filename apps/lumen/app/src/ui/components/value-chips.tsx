import { useQuery } from '@tanstack/react-query';
import { Badge } from '@tuturuuu/ui/badge';
import { fitting, type ValueList } from '../lib/value-list';
import { linksQuery } from '../queries';
import { Markdown } from './markdown';
import { Chips, NameChip } from './name-chip';

/** The values of a field, each on its own. A name opens its record, and one that leads nowhere is only a name. */
export function ValueChips({ list, label, field, record }: { list: ValueList; label: string; field: string;
  /** The record that holds the field, which knows where its links lead. */
  record?: string }) {
  const links = useQuery({ ...linksQuery(record ?? ''), enabled: Boolean(record) && list.values.some(({ title }) => title) }).data?.outgoing ?? [];
  const leads = (title: string) => links.find((link) => link.kind === 'wikilink' && link.field === field && link.label.toLowerCase() === title.toLowerCase())?.record ?? undefined;
  return (
    <Chips label={label}>
      {list.values.map(({ name, title, note, text }, index) => (
        <li key={index} className={text ? 'w-full' : undefined}>
          {title ? <NameChip name={name} note={note} record={leads(title)} picture={list.kind === 'people' ? 'letters' : 'dataset'} />
            : text ? <Markdown text={text} record />
              : <Badge variant="secondary" className="max-w-full whitespace-normal rounded-xl text-left font-normal text-sm [overflow-wrap:anywhere]">{name}</Badge>}
        </li>
      ))}
    </Chips>
  );
}

/** The first values on one line and how many more there are, where there is no room for all of them. */
export function ValueBadges({ list, room }: { list: ValueList; /** About how many letters fit. */ room: number }) {
  const shown = fitting(list.values.map(({ name }) => name), room);
  const more = list.values.length - shown;
  return (
    <ul className="flex min-w-0 items-center gap-1 overflow-hidden">
      {list.values.slice(0, shown).map(({ name }, index) => <li key={index} className={index === shown - 1 ? 'min-w-0' : 'shrink-0'}><Badge variant="secondary" className="block max-w-full truncate font-normal" title={name}>{name}</Badge></li>)}
      {more > 0 && <li className="shrink-0 text-muted-foreground text-xs tabular-nums">+{more}</li>}
    </ul>
  );
}
