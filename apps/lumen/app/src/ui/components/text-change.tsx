import { useMemo, useState } from 'react';
import { useI18n } from '../i18n';
import { asText } from '../lib/entry/as-text';
import { linkTargets } from '../lib/entry/parts';
import { aroundChange, kindOfChange, markWords } from '../lib/text-changes';
import { Markdown } from './markdown';

const LONG = 280;
/** The most letters of source shown before "Show all text". */
const SOURCE = 1_200;
const SIDES = ['before', 'after'] as const;

/** Two versions of a long text, read as the entry is read, with what was added and removed marked in it. */
export function TextChange({ before, after, plain, labels }: {
  before: string; after: string;
  /** The text holds no Markdown, so its signs are part of it. */
  plain?: boolean;
  /** Names for the two versions other than before and after. */
  labels?: { before: string; after: string };
}) {
  const { t } = useI18n();
  const [whole, setWhole] = useState(false);
  const [source, setSource] = useState(false);
  const { kind, parts, cut, full, written } = useMemo(() => {
    const full = plain ? [before, after] as const : [asText(before), asText(after)] as const;
    const found = aroundChange(...full);
    const complete = [linkTargets(full[0]), linkTargets(full[1])] as const;
    return {
      kind: plain ? { removed: Boolean(before.trim()), added: Boolean(after.trim()), lookOnly: false, sameWords: false }
        // Another look for a block changes no words.
        : before !== after && full[0] === full[1] ? { removed: false, added: false, lookOnly: true, sameWords: true } : kindOfChange(...full),
      full,
      written: aroundChange(before, after),
      parts: [complete[0](found[0]), complete[1](found[1])] as const,
      cut: found[0] !== full[0] || found[1] !== full[1] || Math.max(before.length, after.length) > LONG,
    };
  }, [before, after, plain]);
  const raw = plain || source;
  const [from, to] = raw ? whole ? [before, after] : written : whole && !kind.lookOnly ? full : parts;
  const shown = { before: kind.removed || kind.lookOnly || whole, after: kind.added || kind.lookOnly || whole };
  const both = shown.before && shown.after;
  const small = 'text-muted-foreground text-xs underline underline-offset-2';
  return (
    <div className="space-y-2">
      {kind.lookOnly && <p className="text-muted-foreground">{t('timeline.lookOnly')}</p>}
      {(!kind.lookOnly || source) && SIDES.map((side) => shown[side] && (
        <div key={side} className={`rounded-lg border-l-2 bg-muted/50 px-3 py-1.5 ${side === 'after' ? 'border-dynamic-green/60' : ''}`}>
          <p className="text-muted-foreground text-xs">{labels?.[side] ?? t(both ? `timeline.${side}` : side === 'before' ? 'timeline.removedText' : 'timeline.addedText')}</p>
          {!(side === 'before' ? from : to).trim() ? <p>{t('record.empty')}</p>
            : raw ? <SourceText before={from} after={to} side={side} whole={whole} code={!plain} />
              : <Markdown text={side === 'before' ? from : to} record changes={{ other: side === 'before' ? to : from, side, whole }} />}
        </div>
      ))}
      <div className="flex flex-wrap gap-x-3 gap-y-1 empty:hidden">
        {!kind.lookOnly && (whole || cut) && <button type="button" className={small} onClick={() => setWhole(!whole)}>{t(whole ? 'timeline.lessText' : 'timeline.wholeText')}</button>}
        {kind.sameWords && <button type="button" aria-expanded={source} className={small} onClick={() => setSource(!source)}>{t(source ? 'timeline.hideSource' : 'timeline.showSource')}</button>}
      </div>
    </div>
  );
}

/** The text an entry began with, as it is read. */
export function FirstText({ text }: { text: string }) {
  const { t } = useI18n();
  const [whole, setWhole] = useState(false);
  return <>
    <Markdown text={asText(text)} record changes={{ other: '', side: 'after', whole }} />
    {text.length > 2 * LONG && <button type="button" className="mt-1 text-muted-foreground text-xs underline underline-offset-2" onClick={() => setWhole(!whole)}>{t(whole ? 'timeline.lessText' : 'timeline.wholeText')}</button>}
  </>;
}

/** Text exactly as it is stored, with the changed words marked. */
function SourceText({ before, after, side, whole, code }: { before: string; after: string; side: 'before' | 'after'; whole: boolean; code: boolean }) {
  const pieces = useMemo(() => {
    const lines = [before, after].map((text) => text.split('\n'));
    const [old, next] = markWords(lines[0]!.map(signsOf), lines[1]!.map(signsOf));
    const marks = side === 'before' ? old : next;
    const all = marks.words.every((words) => words.every(Boolean));
    const found: { text: string; marked: boolean }[] = [];
    const add = (text: string, marked: boolean) => {
      const last = found.at(-1);
      if (last?.marked === marked) last.text += text; else if (text) found.push({ text, marked });
    };
    lines[side === 'before' ? 0 : 1]!.forEach((line, at) => {
      if (at) add('\n', false);
      let done = 0;
      signsOf(line).forEach((word, index) => {
        const start = line.indexOf(word, done);
        const marked = !all && marks.words[at]![index]!;
        add(line.slice(done, start), Boolean(marked && found.at(-1)?.marked));
        add(word, marked);
        done = start + word.length;
      });
      add(line.slice(done), false);
    });
    return found;
  }, [before, after, side]);
  const Mark = side === 'before' ? 'del' : 'ins';
  let room = whole ? Number.POSITIVE_INFINITY : SOURCE;
  return (
    <p className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${code ? 'font-mono text-xs' : ''}`}>
      {pieces.map(({ text, marked }, at) => {
        if (room <= 0) return null;
        const part = text.length > room ? `${text.slice(0, room)}…` : text;
        room -= text.length;
        return marked ? <Mark key={at} className={side === 'before' ? 'lumen-removed' : 'lumen-added'}>{part}</Mark> : part;
      })}
    </p>
  );
}

/** Words and signs, with a repeated sign such as ** as one. */
const signsOf = (line: string) => line.match(/[\p{L}\p{N}\p{M}]+(?:[.,:/'’-][\p{L}\p{N}\p{M}]+)*|([*_~`#=-])\1*|[^\s\p{L}\p{N}\p{M}]/gu) ?? [];
