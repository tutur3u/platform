import { BLOCK_KINDS, type BlockKind, isBlockKind } from '../../../domain/entry-blocks';
import { LIVE_KINDS, type LiveKind, type LiveSource, newSource, readSource, sourceLines } from './live';
import { listMoments, type Moment } from './moments';
import { numberColumn, type Unit } from './numbers';
import { cells } from './table';

/**
 * A block is a fenced part of Markdown with plain content, such as
 *
 *     ```progress Shelves {color=green}
 *     Reading room: 12 / 40
 *     ```
 *
 * Search, Ask, exports and other apps read it as text. Whatever cannot be read as a block stays that text.
 */
export { BLOCK_KINDS, type BlockKind };
export const TONES = ['note', 'tip', 'important', 'warning'] as const;
export type Tone = (typeof TONES)[number];

export interface TimelineRow { date: string; text: string }
export interface ProgressRow { label: string; now: string; goal: string }
export interface Head { title: string; options: Record<string, string> }
export type Block = Head & (
  | { kind: 'timeline'; rows: TimelineRow[] }
  | { kind: 'chart'; head: string[]; rows: string[][] }
  | { kind: 'callout'; text: string }
  | { kind: 'facts'; rows: { label: string; value: string }[] }
  | { kind: 'progress'; rows: ProgressRow[] }
  | { kind: 'links'; titles: string[] }
  | { kind: 'file'; id: string; name: string }
  | { kind: 'section'; text: string }
  | { kind: LiveKind; source: LiveSource }
);
export type BlockOf<K extends BlockKind> = Extract<Block, { kind: K }>;

/** Enough for real entries, and a bound for text from elsewhere. */
export const MOST = { timeline: 2_000, chart: 500, columns: 12, facts: 200, progress: 100, links: 100, live: 60 } as const;
export const isLive = (block: Block): block is Head & { kind: LiveKind; source: LiveSource } => (LIVE_KINDS as readonly string[]).includes(block.kind);

const HEAD = /^ {0,3}(`{3,}|~{3,})[ \t]*([a-z]+)(?:[ \t]+(.*?))?[ \t]*$/;
const OPTIONS = /(?:^|\s)\{([\w-]+=[\w.,-]+(?:\s+[\w-]+=[\w.,-]+)*)\}$/;
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The outer lines of a whole fenced text, or null when it is not exactly one closed fence. */
export function fenceOf(raw: string) {
  const lines = raw.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  const head = HEAD.exec(lines[0] ?? '');
  if (!head || lines.length < 2) return null;
  const mark = head[1]!;
  const close = new RegExp(`^ {0,3}${mark[0]}{${mark.length},}[ \\t]*$`);
  if (lines.slice(1).findIndex((line) => close.test(line)) !== lines.length - 2) return null;
  const info = head[3] ?? '';
  if (mark[0] === '`' && info.includes('`')) return null;
  const options = Object.create(null) as Record<string, string>;
  const found = OPTIONS.exec(info);
  for (const pair of found?.[1]!.split(/\s+/) ?? []) { const at = pair.indexOf('='); options[pair.slice(0, at)] = pair.slice(at + 1); }
  return { name: head[2]!, title: (found ? info.slice(0, found.index) : info).trim(), options, body: lines.slice(1, -1) };
}

function pairs(body: string[], most: number) {
  const rows: { label: string; value: string }[] = [];
  for (const line of body) {
    if (!line.trim()) continue;
    const found = /^([^:\uFF1A]{1,200})[:\uFF1A](?:\s+(.*))?$/.exec(line.trim());
    if (!found || rows.length >= most) return null;
    rows.push({ label: found[1]!.trim(), value: found[2]?.trim() ?? '' });
  }
  return rows;
}

/** Reads one fenced text as a block, or null when it is anything else. */
export function readBlock(raw: string): Block | null {
  const fence = fenceOf(raw);
  if (!fence || !isBlockKind(fence.name)) return null;
  const { name: kind, title, options, body } = fence;
  const head = { title, options };
  const text = body.join('\n');
  switch (kind) {
    case 'timeline': {
      const items: Moment[] | null = text.trim() ? listMoments(body) : [];
      if (!items || items.length > MOST.timeline) return null;
      return { kind, ...head, rows: items.map((item) => ({ date: item.when?.text.trim() ?? '', text: item.text })) };
    }
    case 'chart': {
      const lines = body.filter((line) => line.trim());
      const first = cells(lines[0] ?? '');
      if (!/^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/.test(lines[1]?.trim() ?? '') || !lines[0]!.includes('|') || cells(lines[1]!).length !== first.length) return null;
      if (first.length < 2 || first.length > MOST.columns || lines.length > MOST.chart + 2) return null;
      const plain = (cell: string) => cell.replaceAll('\\|', '|');
      return { kind, ...head, head: first.map(plain), rows: lines.slice(2).map((line) => { const row = cells(line); return first.map((_, at) => plain(row[at] ?? '')); }) };
    }
    case 'callout': case 'section': return { kind, ...head, text };
    case 'facts': { const rows = pairs(body, MOST.facts); return rows && { kind, ...head, rows }; }
    case 'progress': {
      const rows = pairs(body, MOST.progress)?.map(({ label, value }) => { const [now, goal, ...more] = value.split('/').map((part) => part.trim()); return more.length ? null : { label, now: now ?? '', goal: goal ?? '' }; });
      return rows?.every((row) => row !== null) ? { kind, ...head, rows } : null;
    }
    case 'links': {
      const titles: string[] = [];
      for (const line of body) {
        if (!line.trim()) continue;
        const found = /^\s*[-*+]\s+\[\[([^[\]\n|]{1,200})(?:\|[^[\]\n]{0,200})?\]\]\s*$/.exec(line);
        if (!found || titles.length >= MOST.links) return null;
        titles.push(found[1]!.trim());
      }
      return { kind, ...head, titles };
    }
    case 'file': {
      const rows = pairs(body, 2);
      if (!rows) return null;
      const id = rows.find((row) => row.label === 'id')?.value ?? '';
      if (rows.some((row) => row.label !== 'id' && row.label !== 'name') || (id && !/^[\w-]{1,80}$/.test(id))) return null;
      return { kind, ...head, id, name: rows.find((row) => row.label === 'name')?.value ?? '' };
    }
    case 'records': case 'number': case 'upcoming': {
      const rows = pairs(body, MOST.live);
      const source = rows && readSource(kind, rows);
      return source && { kind, ...head, source };
    }
  }
}

function bodyOf(block: Block): string {
  switch (block.kind) {
    case 'timeline': return block.rows.map(({ date, text }) => {
      const [first, ...rest] = text.split('\n');
      return [`- ${[oneLine(date), first].filter(Boolean).join(': ')}`, ...rest.map((line) => line && `  ${line}`)].join('\n');
    }).join('\n');
    case 'chart': {
      const line = (row: string[]) => `| ${row.map((cell) => oneLine(cell).replace(/\\?\|/g, '\\|')).join(' | ')} |`;
      return [line(block.head), line(block.head.map(() => '---')).replaceAll('\\', ''), ...block.rows.map(line)].join('\n');
    }
    case 'callout': case 'section': return block.text;
    case 'facts': return block.rows.map(({ label, value }) => `${label.replace(/[:\uFF1A]/g, ' ').replace(/\s+/g, ' ').trim() || '-'}: ${oneLine(value)}`.trimEnd()).join('\n');
    case 'progress': return block.rows.map(({ label, now, goal }) => {
      const side = (value: string) => oneLine(value).replaceAll('/', '');
      return `${label.replace(/[:\uFF1A]/g, ' ').replace(/\s+/g, ' ').trim() || '-'}: ${side(now)}${goal.trim() ? ` / ${side(goal)}` : ''}`.trimEnd();
    }).join('\n');
    case 'links': return block.titles.map((title) => `- [[${title.replace(/[[\]|\n]/g, ' ').trim()}]]`).join('\n');
    case 'file': return [`name: ${oneLine(block.name)}`.trimEnd(), ...(block.id ? [`id: ${block.id}`] : [])].join('\n');
    case 'records': case 'number': case 'upcoming': return sourceLines(block.kind, block.source);
  }
}

/** A fence that nothing inside it can close. */
function wrap(info: string, body: string) {
  const mark = info.includes('`') ? '~' : '`';
  const longest = Math.max(2, ...[...body.matchAll(mark === '`' ? /`{3,}/g : /~{3,}/g)].map((found) => found[0].length));
  const fence = mark.repeat(longest + 1);
  return `${fence}${info}\n${body ? `${body}\n` : ''}${fence}`;
}

export function writeBlock(block: Block): string {
  const options = Object.entries(block.options).filter(([key, value]) => /^[\w-]+$/.test(key) && /^[\w.,-]+$/.test(value)).map(([key, value]) => `${key}=${value}`).join(' ');
  return wrap([block.kind, oneLine(block.title), options && `{${options}}`].filter(Boolean).join(' '), bodyOf(block));
}

export interface Progress { ratio: number; unit: Unit; now: number; goal: number }

/** How far a row is: "12 / 40", "$300 / $900" or "60%". Null when it says no number. */
export function progressOf({ now, goal }: ProgressRow, comma = false): Progress | null {
  const read = numberColumn(goal ? [now, goal] : [now], comma);
  const [done, all] = read?.values ?? [];
  if (!read || done === null || done === undefined) return null;
  const full = goal ? all : read.unit.after === '%' ? 100 : null;
  return full && full > 0 ? { ratio: Math.min(1, Math.max(0, done / full)), unit: read.unit, now: done, goal: full } : null;
}

/** What a new block starts with. Nothing is made up: only today's date is filled in. */
export function newBlock(kind: BlockKind, today: string): Block {
  const head = { title: '', options: {} };
  switch (kind) {
    case 'timeline': return { kind, ...head, rows: [{ date: today, text: '' }] };
    case 'chart': return { kind, ...head, options: { type: 'bar' }, head: ['', ''], rows: [['', ''], ['', ''], ['', '']] };
    case 'callout': return { kind, ...head, options: { tone: 'note' }, text: '' };
    case 'facts': return { kind, ...head, rows: [{ label: '', value: '' }, { label: '', value: '' }] };
    case 'progress': return { kind, ...head, rows: [{ label: '', now: '', goal: '' }] };
    case 'links': return { kind, ...head, titles: [] };
    case 'file': return { kind, ...head, id: '', name: '' };
    case 'section': return { kind, ...head, text: '' };
    case 'records': case 'number': case 'upcoming': return { kind, ...head, source: newSource() };
  }
}
