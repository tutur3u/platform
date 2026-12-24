import { Fragment, type ReactNode, useRef } from 'react';
import type { WordBlock, WordFile, WordLook, WordPart, WordText } from '../../../chat-files/office-types';
import { useI18n } from '../../i18n';
import { useTakesFocus } from '../../lib/take-focus';
import { useMarked } from './place';

const TAGS = { b: 'strong', i: 'em', u: 'u', s: 's', sup: 'sup', sub: 'sub', a: 'span' } as const satisfies Record<WordLook, keyof React.JSX.IntrinsicElements>;
type Pictures = WordFile['pictures'];

/** A Word file as one long page to read, in the colors of Lumen. A link in it is only marked, and nothing in it can be pressed. */
export function WordView({ file, name, cut }: { file: WordFile; name: string; /** What is said when a part is left out. */ cut: string }) {
  const { t } = useI18n();
  const page = useRef<HTMLElement>(null);
  useTakesFocus(page);
  useMarked(page);
  const outside = JSON.stringify(file.blocks).includes('"missing":"outside"') || JSON.stringify(file.notes).includes('"missing":"outside"');
  return (
    <div className="file-stage office-stage">
      {file.blocks.length ? <article ref={page} className="word-page" tabIndex={0} aria-label={name}>
        <Blocks blocks={file.blocks} pictures={file.pictures} />
        {file.notes.length > 0 && <section className="word-notes" aria-label={t('files.notes')}>
          <ol>{file.notes.map((blocks, index) => <li key={index}><Blocks blocks={blocks} pictures={file.pictures} /></li>)}</ol>
        </section>}
      </article> : <p role="status">{t('files.noText')}</p>}
      <p className="office-note">{[file.cut && cut, file.unsure && t('files.noNumber'), outside && t('files.outside'), t('files.wordNote')].filter(Boolean).join(' ')}</p>
    </div>
  );
}

function Blocks({ blocks, pictures }: { blocks: WordBlock[]; pictures: Pictures }) {
  const drawn: ReactNode[] = [];
  for (let at = 0; at < blocks.length; at += 1) {
    const block = blocks[at]!;
    if (block.kind === 'table') {
      drawn.push(<div key={at} className="word-table"><table><tbody>{block.rows.map((row, line) => <tr key={line}>{row.cells.map((cell, place) => {
        const Cell = row.head ? 'th' : 'td';
        return <Cell key={place} colSpan={cell.across} rowSpan={cell.down}><Blocks blocks={cell.blocks} pictures={pictures} /></Cell>;
      })}</tr>)}</tbody></table></div>);
    } else if (block.item) {
      const items: WordText[] = [];
      const first = at;
      for (let next = blocks[at]; next?.kind === 'text' && next.item; next = blocks[at]) { items.push(next); at += 1; }
      at -= 1;
      drawn.push(<ul key={first} className="word-list">{items.map((item, index) => <li key={index} data-depth={item.item!.depth || undefined}>
        <span className="word-mark" aria-hidden={!item.item!.mark || undefined}>{item.item!.mark ?? '•'}</span>
        <Line text={item} pictures={pictures} />
      </li>)}</ul>);
    } else drawn.push(<Line key={at} text={block} pictures={pictures} />);
  }
  return drawn;
}

function Line({ text: { parts, level, align }, pictures }: { text: WordText; pictures: Pictures }) {
  // The name of the file is the heading above all of these.
  const Tag = level ? `h${Math.min(6, level + 2)}` as 'h3' : 'p';
  return <Tag data-level={level} data-align={align}>{parts.map((part, index) => <Part key={index} part={part} pictures={pictures} />)}</Tag>;
}

function Part({ part, pictures }: { part: WordPart; pictures: Pictures }) {
  const { t } = useI18n();
  if (typeof part === 'string') return part;
  if ('t' in part) return part.as.reduceRight<ReactNode>((inside, look) => {
    const Tag = TAGS[look];
    return <Tag className={look === 'a' ? 'word-link' : undefined}>{inside}</Tag>;
  }, part.t);
  if ('picture' in part) {
    const picture = pictures[part.picture];
    return picture ? <img src={picture.src} width={picture.width} height={picture.height} alt={part.alt ?? ''} draggable={false} /> : <Fragment />;
  }
  if ('missing' in part) return <span className="word-missing">{t(part.missing === 'outside' ? 'files.outsideOne' : 'files.pictureKind')}</span>;
  if ('note' in part) return <sup>{part.note}</sup>;
  return part.checked ? '☑' : '☐';
}
