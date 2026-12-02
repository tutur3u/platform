import { randomBytes } from 'node:crypto';
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanReason, type JournalEntry } from './guard';
import { cleanServerText } from './output';

/**
 * A local incident timeline: operator notes plus every journal entry recorded
 * while the incident is open, optionally merged with the Hall control audit.
 */
export interface IncidentEvent {
  at: string;
  kind: 'start' | 'note' | 'end';
  text: string;
}

const ID = /^inc_[0-9a-f]{12}$/u;

function dir(home: string) {
  return join(home, 'incidents');
}

export async function currentIncident(home: string) {
  try {
    const id = (await readFile(join(dir(home), 'current'), 'utf8')).trim();
    return ID.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

async function append(home: string, id: string, event: IncidentEvent) {
  await appendFile(
    join(dir(home), `${id}.jsonl`),
    `${JSON.stringify(event)}\n`,
    { mode: 0o600 }
  );
}

export async function startIncident(
  home: string,
  title: string,
  now = new Date()
) {
  const text = cleanReason(title);
  if (!text) throw new Error('Give the incident a short title.');
  if (await currentIncident(home))
    throw new Error(
      'An incident is already open. End it with `ttr edufest incident end`.'
    );
  await mkdir(dir(home), { recursive: true, mode: 0o700 });
  const id = `inc_${randomBytes(6).toString('hex')}`;
  await append(home, id, { at: now.toISOString(), kind: 'start', text });
  await writeFile(join(dir(home), 'current'), `${id}\n`, { mode: 0o600 });
  return id;
}

export async function noteIncident(
  home: string,
  note: string,
  now = new Date()
) {
  const id = await currentIncident(home);
  if (!id)
    throw new Error(
      'No open incident. Start one with `ttr edufest incident start <title>`.'
    );
  const text = cleanReason(note);
  if (!text) throw new Error('The note is empty.');
  await append(home, id, { at: now.toISOString(), kind: 'note', text });
  return id;
}

export async function endIncident(
  home: string,
  summary = 'resolved',
  now = new Date()
) {
  const id = await currentIncident(home);
  if (!id) throw new Error('No open incident.');
  await append(home, id, {
    at: now.toISOString(),
    kind: 'end',
    text: cleanReason(summary) || 'resolved',
  });
  await rm(join(dir(home), 'current'), { force: true });
  return id;
}

async function readLines<T>(path: string): Promise<T[]> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return raw
    .split('\n')
    .filter(Boolean)
    .flatMap((lineText) => {
      try {
        return [JSON.parse(lineText) as T];
      } catch {
        return [];
      }
    });
}

export interface TimelineRow {
  at: string;
  source: 'incident' | 'journal' | 'audit';
  text: string;
}

export async function incidentTimeline(
  home: string,
  id: string,
  audit: unknown[] = []
) {
  if (!ID.test(id)) throw new Error('Unknown incident id.');
  const events = await readLines<IncidentEvent>(join(dir(home), `${id}.jsonl`));
  if (!events.length) throw new Error(`Incident ${id} not found.`);
  const start = events[0]!.at;
  const end = events.find((event) => event.kind === 'end')?.at ?? '9999';
  const journal = (
    await readLines<JournalEntry>(join(home, 'journal.jsonl'))
  ).filter((entry) => entry.at >= start && entry.at <= end);
  const rows: TimelineRow[] = [
    ...events.map((event) => ({
      at: event.at,
      source: 'incident' as const,
      text: `${event.kind}: ${event.text}`,
    })),
    ...journal.map((entry) => ({
      at: entry.at,
      source: 'journal' as const,
      text: `${entry.outcome} ${entry.action} ${JSON.stringify(entry.params)} reason="${entry.reason}" request=${entry.requestId}${entry.error ? ` error=${entry.error}` : ''}`,
    })),
    ...audit.flatMap((row) => {
      if (!row || typeof row !== 'object') return [];
      const record = row as Record<string, unknown>;
      const timestamp =
        typeof record.at === 'number' ? new Date(record.at) : undefined;
      const at =
        timestamp && Number.isFinite(timestamp.getTime())
          ? timestamp.toISOString()
          : undefined;
      if (!at || at < start || at > end) return [];
      const text = [record.actor, record.action, record.target]
        .filter((field): field is string => typeof field === 'string')
        .map(cleanServerText)
        .join(' ');
      return [
        {
          at,
          source: 'audit' as const,
          text,
        },
      ];
    }),
  ];
  return rows.sort((a, b) => a.at.localeCompare(b.at));
}

export function renderTimeline(id: string, rows: TimelineRow[]) {
  return [
    `# Incident ${id}`,
    '',
    '| Time (UTC) | Source | Event |',
    '| --- | --- | --- |',
    ...rows.map(
      (row) =>
        `| ${row.at} | ${row.source} | ${row.text.replace(/\|/gu, '\\|')} |`
    ),
  ].join('\n');
}
