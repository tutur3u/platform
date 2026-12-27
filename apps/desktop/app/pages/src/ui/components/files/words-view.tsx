import { Disclosure, DisclosureTitle } from '../disclosure';
import { type ReactNode, useMemo } from 'react';
import { MAY_BE_HIDDEN } from '../../../data/mail-notes';
import { type ChatText, chatOfJson, chatOfLines } from '../../../previews/chat';
import { wordsKind } from '../../../previews/kinds';
import { type MailText, mailOf, type SlideText, slidesOf } from '../../../previews/written';
import { useI18n } from '../../i18n';
import { DateText } from '../date-text';
import { Markdown } from '../markdown';
import { DocumentPage, MarkdownView } from './document-view';
import { TextTable } from './file-table';
import { JsonView } from './json-view';

/** Messages past this stay in the file, so a chat of many years still opens at once. */
const MESSAGES = 2_000;
/** Letters that are drawn. Colours take time for every letter. */
const MOST = 400_000;
const COLOURED = 100_000;

/**
 * The text of a file in the form its kind has: a table, an email, slides, a conversation. Undefined for a kind without one,
 * and for a text that is not what its name says.
 */
export function useWordsView({ text, name, mime, cut, plain = true }: {
  text: string; name: string; mime?: string;
  /** More follows in the file itself. */
  cut: boolean;
  /** Also a text without a form of its own, and Markdown. A record shows those well where its text is. */
  plain?: boolean;
}): ReactNode {
  const kind = wordsKind(name, mime);
  const read = useMemo(() => {
    if (kind === 'mail') return { mail: mailOf(text) };
    if (kind === 'slides') return { deck: slidesOf(text) };
    if (kind === 'plain') return { chat: chatOfLines(text) };
    if (kind !== 'json') return {};
    try { const json = JSON.parse(text) as unknown; return { json, chat: chatOfJson(json) }; } catch { return {}; }
  }, [text, kind]);
  if (!text.trim()) return undefined;
  if (kind === 'table') return <TextTable text={text} name={name} cut={cut} />;
  if (kind === 'markdown') return plain && <MarkdownView text={text} name={name} cut={cut} />;
  if (read.mail) return <MailView mail={read.mail} name={name} cut={cut} />;
  if (read.deck) return <SlidesView {...read.deck} name={name} cut={cut} />;
  if (read.chat) return <ChatView chat={read.chat} name={name} cut={cut} />;
  if ('json' in read && typeof read.json === 'object' && read.json !== null) return <JsonView value={read.json} name={name} />;
  if (kind === 'json' || kind === 'code') return <CodeView text={text} name={name} language={kind === 'json' ? 'json' : /\.xml$/i.test(name) ? 'xml' : 'yaml'} cut={cut} />;
  return kind === 'plain' && plain ? <PlainView text={text} name={name} cut={cut} /> : undefined;
}

/** What is missing, in one line. */
function useRest(text: string, cut: boolean, most: number) {
  const { t, language } = useI18n();
  return text.length > most ? t('files.shows', { n: most.toLocaleString(language), all: text.length.toLocaleString(language) }) : cut && t('preview.textKept');
}

export function PlainView({ text, name, cut = false }: { text: string; name: string; cut?: boolean }) {
  return <DocumentPage name={name} note={useRest(text, cut, MOST)}><p>{text.slice(0, MOST)}</p></DocumentPage>;
}

function CodeView({ text, name, language, cut }: { text: string; name: string; language: string; cut: boolean }) {
  const shown = text.slice(0, COLOURED);
  // A fence is longer than every row of the same marks in the text, so nothing in it can end it.
  const fence = '~'.repeat(Math.max(3, ...[...shown.matchAll(/~{3,}/g)].map(([marks]) => marks.length + 1)));
  return <DocumentPage name={name} note={useRest(text, cut, COLOURED)}><Markdown text={`${fence}${language}\n${shown}\n${fence}`} /></DocumentPage>;
}

function MailView({ mail, name, cut }: { mail: MailText; name: string; cut: boolean }) {
  const { t } = useI18n();
  return (
    <DocumentPage name={name} note={cut && t('preview.textKept')}>
      <header className="mail-head">
        {mail.subject && <h1>{mail.subject}</h1>}
        <dl>{mail.about.map(({ label, value }) => <div key={label}><dt>{t(`preview.${label}`)}</dt><dd>{label === 'date' ? <Sent value={value} /> : value === '(not given)' ? t('preview.notGiven') : value}</dd></div>)}</dl>
        {mail.notes.length > 0 && <p role="note" className="mt-2 text-muted-foreground text-xs">{mail.notes.map((note) => t(`preview.mail.${note}`)).join(' ')}</p>}
      </header>
      {mail.body && <p>{mail.body.replaceAll(MAY_BE_HIDDEN, `[${t('preview.mail.mark')}]`)}</p>}
      {mail.files.length > 0 && (
        <section aria-label={t('preview.attached')} className="mail-files">
          <h2>{t('preview.attached')}</h2>
          <ul>{mail.files.map((file, index) => (
            <li key={index}>{file.text ? <Disclosure><DisclosureTitle>{file.name}</DisclosureTitle><p>{file.text}</p></Disclosure> : <span>{file.name}{!file.read && <small> ({t('preview.notRead')})</small>}</span>}</li>
          ))}</ul>
        </section>
      )}
    </DocumentPage>
  );
}

/** The sender's clock, with its distance from UTC when the mail says so. */
function Sent({ value }: { value: string }) {
  const [, day, time, zone = ''] = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})(?: ([+-]\d{4}))?$/.exec(value) ?? [];
  return day ? <><DateText value={day} />, {time}{zone && <span className="text-muted-foreground"> UTC{zone.slice(0, 3)}:{zone.slice(3)}</span>}</> : value;
}

/** Rows of a table stand with tabs between their cells. They are put together again, and other lines keep their depth. */
function blocksOf(lines: string[]) {
  const blocks: ({ rows: string[][] } | { text: string; depth: number })[] = [];
  for (const line of lines) {
    const last = blocks.at(-1);
    if (line.includes('\t')) { if (last && 'rows' in last) last.rows.push(line.split('\t')); else blocks.push({ rows: [line.split('\t')] }); }
    else blocks.push({ text: line.trim(), depth: Math.min(4, Math.floor((line.length - line.trimStart().length) / 2)) });
  }
  return blocks;
}

function SlidesView({ before, slides, name, cut }: { before: string; slides: SlideText[]; name: string; cut: boolean }) {
  const { t } = useI18n();
  return (
    <DocumentPage name={name} note={[t('preview.slideText'), cut && t('preview.textKept')].filter(Boolean).join(' ')}>
      {before && <p className="text-muted-foreground text-xs">{before}</p>}
      <ol className="slides" aria-label={t('preview.slides')}>
        {slides.map((slide) => (
          <li key={slide.number} data-slide={slide.number}>
            <p className="slide-number">{t('preview.slide', { n: slide.number })}{slide.hidden && ` (${t('preview.hiddenSlide')})`}</p>
            {slide.title && <h2>{slide.title}</h2>}
            {blocksOf(slide.lines).map((block, index) => 'rows' in block
              ? <div key={index} className="document-table"><table><tbody>{block.rows.map((row, at) => <tr key={at}>{row.map((cell, column) => <td key={column}>{cell}</td>)}</tr>)}</tbody></table></div>
              : <p key={index} data-depth={block.depth || undefined}>{block.text}</p>)}
            {slide.notes && <aside><strong>{t('preview.notes')}</strong><p>{slide.notes}</p></aside>}
          </li>
        ))}
      </ol>
    </DocumentPage>
  );
}

function ChatView({ chat, name, cut }: { chat: ChatText; name: string; cut: boolean }) {
  const { t, language } = useI18n();
  const count = (n: number) => n.toLocaleString(language);
  const shown = chat.lines.slice(0, MESSAGES);
  const more = chat.lines.length > MESSAGES;
  return (
    <DocumentPage name={name} note={more ? t('preview.messagesMost', { n: count(MESSAGES), all: count(chat.lines.length) }) : cut && t('preview.textKept')}>
      {chat.name && <h1>{chat.name}</h1>}
      <p className="text-muted-foreground text-xs">{t('preview.messages', { n: count(chat.lines.length) })}</p>
      <ol className="chat-lines">
        {shown.map((line, index) => {
          const before = shown[index - 1];
          const day = before?.day !== line.day;
          return (
            <li key={index}>
              {day && <p className="chat-day"><DateText value={line.day} relative={false} /></p>}
              {(day || before?.from !== line.from) && <p className="chat-from">{line.from}</p>}
              <div><p>{line.text}</p><time>{line.time}</time></div>
            </li>
          );
        })}
      </ol>
    </DocumentPage>
  );
}
