import { randomBytes } from 'node:crypto';
import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanReason, type JournalEntry } from './guard';
import { cleanServerText } from './output';
import {
  privateDirectory,
  readPrivateFile,
  withPrivateLock,
  writePrivateFile,
} from './private-files';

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

async function storedIncident(home: string) {
  if (!(await privateDirectory(home, dir(home)))) return;
  const id = (
    await readPrivateFile(
      join(dir(home), 'current'),
      'EduFest incident pointer'
    )
  )?.trim();
  return id && ID.test(id) ? id : undefined;
}

export async function currentIncident(home: string) {
  const id = await storedIncident(home);
  if (!id) return;
  const events = await readLines<IncidentEvent>(join(dir(home), `${id}.jsonl`));
  if (!events.some((event) => event.kind === 'end')) return id;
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
  return withPrivateLock(home, 'incidents.lock', async () => {
    if (await currentIncident(home))
      throw new Error(
        'An incident is already open. End it with `ttr edufest incident end`.'
      );
    await privateDirectory(home, dir(home), true);
    const id = `inc_${randomBytes(6).toString('hex')}`;
    await append(home, id, { at: now.toISOString(), kind: 'start', text });
    await writePrivateFile(join(dir(home), 'current'), `${id}\n`);
    return id;
  });
}

export async function noteIncident(
  home: string,
  note: string,
  now = new Date()
) {
  const text = cleanReason(note);
  if (!text) throw new Error('The note is empty.');
  return withPrivateLock(home, 'incidents.lock', async () => {
    const id = await currentIncident(home);
    if (!id)
      throw new Error(
        'No open incident. Start one with `ttr edufest incident start <title>`.'
      );
    await append(home, id, { at: now.toISOString(), kind: 'note', text });
    return id;
  });
}

export async function endIncident(
  home: string,
  summary = 'resolved',
  now = new Date(),
  requestedId?: string
) {
  return withPrivateLock(home, 'incidents.lock', async () => {
    const id = requestedId ?? (await storedIncident(home));
    if (!id || !ID.test(id)) throw new Error('No matching EduFest incident.');
    if (!(await privateDirectory(home, dir(home))))
      throw new Error('No matching EduFest incident.');
    const filename = join(dir(home), `${id}.jsonl`);
    const events = await readLines<IncidentEvent>(filename);
    if (!events.length) throw new Error('No matching EduFest incident.');
    if (events.some((event) => event.kind === 'end')) return id;
    events.push({
      at: now.toISOString(),
      kind: 'end',
      text: cleanReason(summary) || 'resolved',
    });
    await writePrivateFile(
      filename,
      `${events.map((event) => JSON.stringify(event)).join('\n')}\n`
    );
    return id;
  });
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
  if (!(await privateDirectory(home, dir(home))))
    throw new Error(`Incident ${id} not found.`);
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
    ...rows.map((row) => {
      const event = row.text
        .replaceAll(/\r\n|[\r\n]/gu, ' ')
        .replaceAll('&', '&amp;')
        .replaceAll('\\', '&#92;')
        .replaceAll('|', '&#124;');
      return `| ${row.at} | ${row.source} | ${event} |`;
    }),
  ].join('\n');
}
