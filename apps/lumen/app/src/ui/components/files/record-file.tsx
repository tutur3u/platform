import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type ReactNode, useId, useState } from 'react';
import { LIMITS } from '../../../domain/fields';
import { tableKind } from '../../../previews/kinds';
import { originalQuery, unlessGone } from '../../chat-files';
import { useI18n } from '../../i18n';
import { SavedFile } from './file-preview';
import { TextTable } from './file-table';

/** A text as long as a record holds, or a little less where it ended in spaces, was longer in its file. */
const CUT = LIMITS.longtext - 200;

/** The file behind a record, before anything else about it. Without an original that can be drawn, its text takes that place. */
export function RecordFile({ record, name, text, writing, children }: {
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
  const [open, setOpen] = useState(false);
  const query = useQuery(originalQuery(record));
  const original = unlessGone(query);
  // Its place is kept, so what stands below does not jump.
  if (query.isPending) return <div className="record-file-wait" />;
  const kept = text && tableKind(name) === 'csv' ? <TextTable text={text} name={name} cut={text.length >= CUT} /> : null;
  const drawn = original?.kind ? <SavedFile key={original.id} original={original} />
    : kept;
  if (!drawn) return <div className="max-w-[48rem]">{children}</div>;
  const shown = open || writing;
  return (
    <div className="space-y-2">
      {drawn}
      {children && <>
        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-muted-foreground" aria-expanded={shown} aria-controls={id} disabled={writing} onClick={() => setOpen(!open)}>
          <ChevronDown aria-hidden="true" className={`transition-transform motion-reduce:transition-none ${shown ? 'rotate-180' : ''}`} />{t('preview.text')}
        </Button>
        <div id={id} hidden={!shown} className="max-w-[48rem]">{shown && children}</div>
      </>}
    </div>
  );
}
