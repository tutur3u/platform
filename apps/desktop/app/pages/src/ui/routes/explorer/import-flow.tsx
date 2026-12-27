import { cn } from '@tuturuuu/utils/format';
import { useLayoutEffect, useRef, useState } from 'react';
import type { ImportOutcome } from '../../../mind/import-outcome';
import type { FileKind } from '../../../mind/import-states';
import { flowLayout } from '../../lib/flow-layout';
import { ReadBar, TONES, useImportWords } from './import-parts';
import type { ImportSearch } from './search';

const STATES = ['done', 'skipped', 'failed', 'waiting'] as const;
const NOW = ['linked', 'alone', 'deleted'] as const;
type Now = (typeof NOW)[number];
/** Kinds with a row of their own. The rest share one. */
const KINDS = 5;
/** From this width on, three columns with their words fit beside each other. */
const WIDE = 680;
const [LEFT, RIGHT, BAR, HEAD, SPACE] = [172, 172, 8, 28, 8];
/** A record without a connection is the same colour, only fainter: it is a record all the same. */
const FAINT: Record<Now, number> = { linked: 1, alone: 0.4, deleted: 1 };
const NOW_TONE: Record<Now, string> = { linked: TONES.done, alone: TONES.done, deleted: TONES.skipped };

type Kind = Omit<ImportOutcome['kinds'][number], 'kind'> & { kind: FileKind | 'rest' };
const totalOf = (item: Kind) => item.done + item.skipped + item.failed + item.waiting;
function kindsOf(kinds: ImportOutcome['kinds']): Kind[] {
  if (kinds.length <= KINDS + 1) return kinds;
  const rest: Kind = { kind: 'rest', done: 0, skipped: 0, failed: 0, waiting: 0 };
  // "Other files" beside "More kinds" would only raise the question what the difference is.
  const own = kinds.filter((item) => item.kind !== 'other').slice(0, KINDS);
  for (const item of kinds) if (!own.includes(item)) for (const state of STATES) rest[state] += item[state];
  return [...own, rest];
}

/** What the files turned into, from their kind to the records as they are now. */
export function ImportFlow({ outcome, onShow }: { outcome: ImportOutcome; onShow: (part: Partial<ImportSearch>) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const own = box.current!;
    const measure = () => setWidth(own.clientWidth);
    const sizes = new ResizeObserver(measure);
    sizes.observe(own);
    measure();
    return () => sizes.disconnect();
  }, []);
  const kinds = kindsOf(outcome.kinds);
  return <div ref={box} className="min-w-0">{width >= WIDE ? <Drawn width={width} kinds={kinds} records={outcome.records} onShow={onShow} /> : width > 0 && <Listed kinds={kinds} records={outcome.records} onShow={onShow} />}</div>;
}

interface Parts { kinds: Kind[]; records: ImportOutcome['records']; onShow: (part: Partial<ImportSearch>) => void }

function Drawn({ width, kinds, records, onShow }: Parts & { width: number }) {
  const { t, number, state } = useImportWords();
  const sum = (key: (typeof STATES)[number]) => kinds.reduce((all, item) => all + item[key], 0);
  const { parts, ways, height } = flowLayout([
    kinds.map((item) => ({ id: item.kind, value: totalOf(item) })), STATES.map((id) => ({ id, value: sum(id) })), NOW.map((id) => ({ id, value: records[id] })),
  ], [...kinds.flatMap((item) => STATES.map((to) => ({ from: item.kind, to, value: item[to] }))), ...NOW.map((to) => ({ from: 'done', to, value: records[to] }))]);
  const x = [LEFT, LEFT + (width - LEFT - RIGHT - BAR) / 2, width - RIGHT - BAR];
  const name = (id: string) => NOW.some((item) => item === id) ? t(`turn.now.${id as Now}`) : STATES.some((item) => item === id) ? state(id as (typeof STATES)[number]) : t(`turn.kind.${id as Kind['kind']}`);
  const look = (id: string) => NOW.some((item) => item === id) ? { fill: NOW_TONE[id as Now], opacity: FAINT[id as Now] } : { fill: STATES.some((item) => item === id) ? TONES[id as keyof typeof TONES] : 'var(--foreground)', opacity: 1 };
  const open = (id: string, column: number) => column === 0 ? id === 'rest' ? undefined : () => onShow({ kind: id as FileKind })
    : column === 1 ? () => onShow({ state: id as (typeof STATES)[number] }) : undefined;
  return (
    <svg role="group" aria-label={t('turn.title')} width={width} height={height + HEAD} className="block">
      {(['turn.files', 'turn.became', 'turn.records'] as const).map((key, column) => (
        <foreignObject key={key} x={column ? x[column]! : 0} y={0} width={column ? RIGHT + BAR : LEFT + BAR} height={HEAD}>
          <p className={cn('truncate text-muted-foreground text-xs', !column && 'text-right')}>{t(key)}</p>
        </foreignObject>
      ))}
      <g transform={`translate(0 ${HEAD})`}>
        {ways.map((way) => {
          const last = way.from === 'done';
          const [from, to] = last ? [x[1]! + BAR, x[2]!] : [x[0]! + BAR, x[1]!];
          const middle = (from + to) / 2;
          const [a, b] = [way.start + way.width / 2, way.end + way.width / 2];
          const { fill, opacity } = look(way.to);
          return <path key={`${way.from} ${way.to}`} d={`M${from} ${a}C${middle} ${a} ${middle} ${b} ${to} ${b}`} fill="none" stroke={fill} strokeWidth={way.width} opacity={way.to === 'waiting' ? 0.8 : 0.3 * opacity}>
            <title>{t('turn.way', { from: name(way.from), to: name(way.to), n: number(way.value) })}</title>
          </path>;
        })}
        {parts.map((part) => <rect key={part.id} x={x[part.column]} y={part.bar} width={BAR} height={part.barHeight} rx={2} {...look(part.id)} />)}
        {parts.map((part) => (
          <foreignObject key={part.id} x={part.column ? x[part.column]! + BAR + SPACE : 0} y={part.row} width={part.column ? RIGHT - SPACE : LEFT - SPACE} height={part.rowHeight}>
            <Words n={number(part.value)} name={name(part.id)} right={!part.column} onClick={open(part.id, part.column)} />
          </foreignObject>
        ))}
      </g>
    </svg>
  );
}

function Words({ n, name, right, onClick }: { n: string; name: string; right: boolean; onClick?: () => void }) {
  const words = <><span className="block font-semibold tabular-nums">{n}</span><span className="block truncate text-muted-foreground">{name}</span></>;
  const look = cn('block max-w-full px-1 text-sm', right ? 'text-right' : 'text-left');
  return (
    <div className={cn('flex h-full items-center', right && 'justify-end')}>
      {onClick ? <button type="button" title={name} onClick={onClick} className={cn(look, 'rounded-sm hover:bg-accent')}>{words}</button>
        : <div title={name} className={look}>{words}</div>}
    </div>
  );
}

/** The same numbers one under the other, where the columns do not fit. */
function Listed({ kinds, records, onShow }: Parts) {
  const { t, number } = useImportWords();
  const made = records.linked + records.alone + records.deleted;
  return (
    <div className="space-y-5">
      <section aria-label={t('turn.files')} className="space-y-1">
        <p className="flex justify-between gap-3 text-muted-foreground text-xs"><span>{t('turn.files')}</span><span>{t('read.state.done')}</span></p>
        <ul>{kinds.map((item) => {
          const inside = <><span className="flex justify-between gap-3"><span className="truncate">{t(`turn.kind.${item.kind}`)}</span><span className="shrink-0 text-muted-foreground tabular-nums">{t('read.of', { done: number(item.done), total: number(totalOf(item)) })}</span></span><ReadBar parts={item} /></>;
          return <li key={item.kind}>{item.kind === 'rest' ? <div className="space-y-1.5 py-1.5 text-sm">{inside}</div>
            : <button type="button" className="-mx-2 block w-[calc(100%+1rem)] space-y-1.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent" onClick={() => onShow({ kind: item.kind as FileKind })}>{inside}</button>}</li>;
        })}</ul>
      </section>
      {made > 0 && <section aria-label={t('turn.records')} className="space-y-1">
        <p className="text-muted-foreground text-xs">{t('turn.records')}</p>
        <ul className="space-y-2">{NOW.filter((key) => records[key]).map((key) => <li key={key} className="space-y-1.5 text-sm">
          <span className="flex justify-between gap-3"><span>{t(`turn.now.${key}`)}</span><span className="font-medium tabular-nums">{number(records[key])}</span></span>
          <Share value={records[key]} of={made} tone={NOW_TONE[key]} opacity={FAINT[key]} />
        </li>)}</ul>
      </section>}
    </div>
  );
}

/** One number as a part of a whole. */
export const Share = ({ value, of, tone = TONES.done, opacity = 1 }: { value: number; of: number; tone?: string; opacity?: number }) => (
  <svg aria-hidden="true" viewBox="0 0 1000 10" preserveAspectRatio="none" className="block h-2 w-full overflow-hidden rounded-full bg-muted">
    <rect width={Math.max(4, value / of * 1000)} height={10} fill={tone} opacity={opacity} />
  </svg>
);
