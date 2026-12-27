import { useQuery } from '@tanstack/react-query';
import { ChevronDown, File } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type ReactNode, useId, useRef, useState } from 'react';
import { LIMITS } from '../../../domain/fields';
import type { Place } from '../../../previews/passage';
import { isWhole, isWord, tableKind, wordsKind } from '../../../previews/kinds';
import { originalQuery, unlessGone } from '../../chat-files';
import type { SourceFile } from '../../../previews/source-types';
import { useI18n } from '../../i18n';
import { filesize } from '../local-job-progress';
import { useLate } from '../../lib/late';
import { sourceBytes, sourceDocument, sourceFileQuery, sourceTable, sourceTextQuery } from '../../previews-api';
import { KeepOriginal, ShowInFinder } from './keep-original';
import { SavedFile } from './file-preview';
import { SavedTable } from './file-table';
import { OfficeView } from './office-view';
import { PdfView } from './pdf-view';
import { PlaceContext, useMarked } from './place';
import { PlainView, useWordsView } from './words-view';

/** A text as long as a record holds, or a little less where it ended in spaces, was longer in its file. */
const CUT = LIMITS.longtext - 200;

const WHY = {
  mind_missing: 'preview.moved', mind_no_access: 'preview.noAccess', data_size: 'preview.tooBig', data_file_invalid: 'preview.damaged', mind_zip_locked: 'preview.locked',
  mind_no_answer: 'preview.noAnswer',
} as const satisfies Record<NonNullable<SourceFile['trouble']>, string>;

/** A file drawn from where it is. `kept` stands in when it cannot be drawn after all. */
function inPlace(record: string, { name, finder }: SourceFile, kept: ReactNode) {
  if (tableKind(name)) return <SavedTable key={record} address={sourceTable(record)} name={name} words={kept} finder={finder} />;
  if (/\.pdf$/i.test(name)) return <PdfView key={record} load={() => sourceBytes(record)} name={name} words={kept} />;
  if (isWord(name)) return <OfficeView key={record} from={{ id: record, name, address: sourceDocument(record) }} words={kept} />;
  return null;
}

/** What is known of a file that cannot be drawn and has no text either. */
function NoPreview({ name, bytes }: { name: string; bytes: number }) {
  const { t, language } = useI18n();
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-card p-4 text-sm">
      <File aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <p className="font-medium [overflow-wrap:anywhere]">{name}</p>
        <p className="text-muted-foreground">{filesize(bytes, language)} · {t('preview.none')}</p>
      </div>
    </div>
  );
}

/** The text of a record as its page shows it, with the passage marked. */
function Marked({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useMarked(box);
  return <div ref={box}>{children}</div>;
}

/** The file behind a record, before anything else about it. Without an original that can be drawn, its text takes that place. */
export function RecordFile({ place, ...file }: Parameters<typeof FileOf>[0] & { /** What of it was cited or looked for. It opens there. */ place?: Place }) {
  return <PlaceContext value={place}><FileOf {...file} /></PlaceContext>;
}

function FileOf({ record, name, text, writing, children }: {
  record: string;
  name: string;
  /** What the record holds of its text. */
  text: string;
  /** The text is being edited, so it is in sight. */
  writing: boolean;
  /** The text as the record holds it. */
  children: ReactNode;
}) {
  const { t } = useI18n();
  const id = useId();
  const [chosen, setOpen] = useState<boolean>();
  const query = useQuery(originalQuery(record));
  const original = unlessGone(query);
  // A file in a folder or zip is read there, because it can be newer than a copy. Lumen keeps the originals of the others.
  const placed = useQuery(sourceFileQuery(record));
  const at = unlessGone(placed);
  const source = at?.file ?? undefined;
  const kind = wordsKind(name);
  const cut = text.length >= CUT;
  const whole = useQuery({ ...sourceTextQuery(record), enabled: Boolean(source && !source.trouble) && cut && isWhole(kind) && kind !== 'table' });
  const kept = useWordsView({ text: whole.data ?? text, name, cut: cut && !whole.data, plain: Boolean(whole.data) });
  const waiting = query.isPending || placed.isPending || whole.isLoading;
  const late = useLate(waiting);
  // Its place is kept, so what stands below does not jump. A drive that takes long does not hide the text.
  if (waiting && !late) return <div className="record-file-wait" />;
  const saved = original?.kind ? <SavedFile key={original.id} original={original} alone /> : kept;
  // What the words of a Word file or a PDF look like is not known, so they stand there as they are.
  const words = kept || text.trim() && <PlainView text={text} name={name} cut={cut} />;
  const drawn = source && !source.trouble ? inPlace(record, source, words) ?? saved : saved;
  const said = source?.trouble ? !original && t(WHY[source.trouble], { source: source.source }) : source?.changed && t('preview.changed');
  const why = said && <p role="status" className="text-muted-foreground text-xs">{said}</p>;
  const keep = !waiting && <>{source?.finder && <ShowInFinder record={record} />}{!original && at && !at.closed && <KeepOriginal record={record} name={name} source={source} />}</>;
  const known = original ? { name: original.name, bytes: original.bytes } : source;
  if (!drawn) return <div className="max-w-[48rem] space-y-2">{why}{!text.trim() && known && !waiting && <NoPreview {...known} />}<Marked>{children}</Marked>{keep}</div>;
  // What is said or written in a recording, video or picture is not in sight, so its words are open beside it.
  const seen = ['picture', 'audio', 'video'].includes(original?.kind ?? '');
  const shown = (chosen ?? (seen && Boolean(text.trim()))) || writing;
  return (
    <div className="space-y-2">
      {why}{drawn}
      <div className="flex flex-wrap items-center gap-x-1">
        {children && <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-muted-foreground" aria-expanded={shown} aria-controls={id} disabled={writing} onClick={() => setOpen(!shown)}>
          <ChevronDown aria-hidden="true" className={`transition-transform motion-reduce:transition-none ${shown ? 'rotate-180' : ''}`} />{t('preview.text')}
        </Button>}
        {keep}
      </div>
      {children && <div id={id} hidden={!shown} className="max-w-[48rem]">{shown && children}</div>}
    </div>
  );
}
