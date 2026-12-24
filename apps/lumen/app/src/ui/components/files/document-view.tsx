import { type ReactNode, useMemo, useRef } from 'react';
import { useI18n } from '../../i18n';
import { useTakesFocus } from '../../lib/take-focus';
import { Markdown } from '../markdown';
import { useMarked } from './place';
import './document.css';

/** The page of a document: as wide as reads well, and as high as it is until it has to scroll. */
export function DocumentPage({ name, note, children }: { name: string; note?: ReactNode; children: ReactNode }) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  useTakesFocus(box);
  useMarked(box);
  return (
    <div className="file-stage document-stage">
      <div ref={box} className="document-scroll" role="group" tabIndex={0} aria-label={t('preview.document', { name })}>
        <article className="document-page">{children}</article>
      </div>
      {note && <p role="note" className="table-note">{note}</p>}
    </div>
  );
}

/** Formatting takes time for every letter, so a longer text is formatted up to here. */
const MOST = 200_000;
/** What stands before a text for programs. As Markdown its lines would run into one heading. */
const front = (text: string) => text.replace(/^\uFEFF?---\r?\n([\s\S]{1,20000}?)\r?\n---(?=\r?\n|$)/, (_, lines: string) => `~~~yaml\n${lines}\n~~~\n`);

export function MarkdownView({ text, name, cut = false }: { text: string; name: string; /** More follows in the file itself. */ cut?: boolean }) {
  const { t, language } = useI18n();
  const shown = useMemo(() => front(text.slice(0, MOST)), [text]);
  return (
    <DocumentPage name={name} note={text.length > MOST && t('files.shows', { n: MOST.toLocaleString(language), all: text.length.toLocaleString(language) }) || cut && t('preview.textKept')}>
      <Markdown text={shown} />
    </DocumentPage>
  );
}
