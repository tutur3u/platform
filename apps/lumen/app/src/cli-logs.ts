import { parseArgs } from 'node:util';
import { LumenError } from './errors';
import { DEFAULT_LOG_LIMIT, LOG_CAP, LOG_LEVELS, LOG_SOURCES, Logger, MAX_LOG_LIMIT, type LogEntry } from './logs/logger';
import { logsPath } from './paths';

function print(entry: LogEntry, asJson: boolean) {
  if (asJson) {
    console.log(JSON.stringify(entry));
    return;
  }
  const text = [new Date(entry.ts).toISOString(), entry.level, entry.source, entry.event, entry.message].join(' ');
  console.log(text.replace(/[\x00-\x1f\x7f-\x9f]/g, ' '));
}

export async function logsCommand(home: string, args: string[]) {
  const { values } = parseArgs({
    args,
    options: {
      level: { type: 'string' },
      source: { type: 'string' },
      search: { type: 'string' },
      limit: { type: 'string' },
      follow: { type: 'boolean' },
      json: { type: 'boolean' },
    },
  });
  const level = LOG_LEVELS.find((item) => item === values.level);
  const source = LOG_SOURCES.find((item) => item === values.source);
  const limit = values.limit === undefined ? DEFAULT_LOG_LIMIT : Number(values.limit);
  if ((values.level !== undefined && !level) || (values.source !== undefined && !source) ||
    (values.limit !== undefined && !/^\d+$/.test(values.limit)) || !Number.isInteger(limit) || limit < 1 || limit > MAX_LOG_LIMIT) {
    throw new LumenError('usage', 400, 'Run: bun run lumen logs [--level L] [--source S] [--search Q] [--limit N] [--follow] [--json]');
  }
  const logger = new Logger(logsPath(home), { readonly: true });
  const query = { level, source, limit, q: values.search };
  const initial = logger.list(query);
  for (const entry of values.follow ? initial.entries.toReversed() : initial.entries) print(entry, values.json === true);
  if (!values.follow) return;

  let after = initial.lastId;
  while (true) {
    await Bun.sleep(1_000);
    for (let remaining = LOG_CAP; remaining > 0;) {
      const page = logger.list({ ...query, after, limit: MAX_LOG_LIMIT }, 'oldest');
      for (const entry of page.entries) print(entry, values.json === true);
      after = page.lastId;
      if (page.entries.length < MAX_LOG_LIMIT) break;
      remaining -= page.entries.length;
    }
  }
}
