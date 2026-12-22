import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { Logger, LOG_CAP } from '../src/logs/logger';
import { containsSecret } from '../src/secrets/redact';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

test('list filters by severity, source, message, event, and cursor', () => {
  const logger = new Logger(':memory:', { now: () => 100 });
  try {
    logger.log('debug', 'ai', 'prepare', 'Ready');
    logger.log('info', 'app', 'search', 'percent %');
    logger.log('warn', 'ai', 'search', 'Ready slowly');
    logger.log('error', 'server', 'dispatch', 'internal_error');

    expect(logger.list().entries.map(({ id }) => id)).toEqual([4, 3, 2, 1]);
    expect(logger.list({ level: 'warn' }).entries.map(({ id }) => id)).toEqual([4, 3]);
    expect(logger.list({ source: 'ai', level: 'info', after: 1 }).entries.map(({ id }) => id)).toEqual([3]);
    expect(logger.list({ q: 'sEArCh' }).entries.map(({ id }) => id)).toEqual([3, 2]);
    expect(logger.list({ q: '%' }).entries.map(({ id }) => id)).toEqual([2]);
    expect(logger.list({ after: 2, limit: 1 }).lastId).toBe(4);
    expect(logger.list({ after: 5 })).toEqual({ entries: [], lastId: 5 });

    logger.clear();
    logger.log('info', 'app', 'test', 'After clearing', { count: 1 });
    expect(logger.list({ after: 4 })).toEqual({
      entries: [{ id: 5, ts: 100, level: 'info', source: 'app', event: 'test', message: 'After clearing', data: { count: 1 } }],
      lastId: 5,
    });
  } finally {
    logger.close();
  }
});

test('the file is private and uses WAL, and open and prune enforce retention and the row cap', () => {
  const { home, cleanup } = temporaryHome();
  const path = join(home, 'logs.db');
  const day = 86_400_000;
  let now = 20 * day;
  const options = { now: () => now, retentionDays: () => 2 };
  const writer = new Logger(path, options);
  writer.log('info', 'app', 'test', 'old');
  now += 2 * day + 1;
  writer.log('warn', 'app', 'test', 'keep at the cutoff');
  now += 2 * day;
  writer.close();
  const logger = new Logger(path, options);
  const sql = new Database(path);
  try {
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(sql.query('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' });
    expect(logger.list().entries.map(({ message }) => message)).toEqual(['keep at the cutoff']);
    sql.query(`
      WITH RECURSIVE seq(n) AS (VALUES (1) UNION ALL SELECT n + 1 FROM seq WHERE n < ?)
      INSERT INTO entries (ts, level, source, event, message)
      SELECT ?, 'info', 'app', 'test', printf('%d', n) FROM seq
    `).run(LOG_CAP + 1, now);
    logger.prune();
    expect(sql.query('SELECT COUNT(*) AS n FROM entries').get()).toEqual({ n: LOG_CAP });
    expect(sql.query('SELECT message FROM entries ORDER BY id LIMIT 1').get()).toEqual({ message: '2' });
    logger.log('info', 'app', 'test', 'new');
    expect(sql.query('SELECT COUNT(*) AS n FROM entries').get()).toEqual({ n: LOG_CAP });
    expect(sql.query('SELECT message FROM entries ORDER BY id LIMIT 1').get()).toEqual({ message: '3' });
    now += 2 * day + 1;
    logger.prune();
    expect(logger.list()).toEqual({ entries: [], lastId: 0 });
  } finally {
    sql.close();
    logger.close();
    cleanup();
  }
});

function modelReply(text: string) {
  return Response.json({
    id: 'chat_1',
    object: 'chat.completion',
    created: 1,
    model: 'test-model',
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
  });
}

test('generation and Ask record usage and counts, with capped and redacted generation prompt logging', async () => {
  const { home, cleanup } = temporaryHome();
  const record = 'Text held in a supplied record';
  const key = canaryKey();
  const instruction = 'Private instruction for the provider';
  let reply = () => modelReply(JSON.stringify({ records: [{ title: 'A title', body: record, tags: '' }] }));
  const app = openApp(home, { keychain: memoryKeychain(), fetch: async () => reply() });
  try {
    await app.secrets.set('tuturuuu-ai', key);
    const request = { collectionId: 'default-notes', provider: 'tuturuuu-ai', model: 'test-model', count: 1 };
    await app.generation.run({ ...request, instruction: `${instruction} ${key}` });
    reply = () => modelReply('A citation [1]');
    await app.generation.ask({ ...request, question: 'Private question for the model' });

    const quiet = app.logger.list({ source: 'ai' }).entries;
    expect(quiet.map(({ event }) => event)).toEqual(['ask', 'generate']);
    for (const { data } of quiet) {
      expect(data).toMatchObject({
        provider: 'tuturuuu-ai', model: 'test-model', recordCount: 1,
        usage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 },
      });
      expect(data?.latencyMs).toBeGreaterThanOrEqual(0);
      expect(data?.prompt).toBeUndefined();
    }
    expect(JSON.stringify(quiet)).not.toContain(record);
    expect(JSON.stringify(quiet)).not.toContain(instruction);
    expect(app.logger.list({ source: 'generation' }).entries[0]?.data).toMatchObject({
      requested: 1, created: 1, skipped: 0, preview: false,
    });

    app.store.setSetting('logs.verbose', 'true');
    reply = () => modelReply(JSON.stringify({ records: [{ title: 'Review this', body: '', tags: '' }] }));
    await app.generation.run({ ...request, instruction: `${instruction} ${key} ${'p'.repeat(2050)}`, preview: true });
    const verbose = app.logger.list({ source: 'ai', limit: 1 }).entries[0]?.data?.prompt;
    expect(verbose).toBeString();
    expect((verbose as string).length).toBe(2000);
    expect(verbose).toContain(`${instruction} [redacted]`);
    expect(app.logger.list({ source: 'generation', limit: 1 }).entries[0]?.data).toMatchObject({
      requested: 1, created: 0, skipped: 0, preview: true,
    });

    reply = () => new Response(key, { status: 401 });
    await expect(app.generation.ask({ ...request, question: 'Can the provider answer?' })).rejects.toThrow('provider_auth');
    expect(app.logger.list({ level: 'error', source: 'ai' }).entries[0]?.data).toMatchObject({ errorCode: 'provider_auth' });

    reply = () => modelReply('An answer [1]');
    await app.generation.ask({ ...request, question: Buffer.from(key).toString('base64') });
    expect(app.logger.list({ source: 'ai', limit: 1 }).entries[0]?.data?.prompt).toBeUndefined();

    for (const name of readdirSync(home).filter((file) => file.startsWith('logs.db'))) {
      const bytes = readFileSync(join(home, name)).toString('latin1');
      expect(containsSecret(bytes, key)).toBe(false);
      expect(bytes).not.toContain(record);
      expect(bytes).not.toContain('Private question for the model');
    }
    const history = app.db.query('SELECT prompt FROM generations').all();
    expect(history).toEqual([{ prompt: '' }, { prompt: '' }]);
  } finally {
    app.close();
    cleanup();
  }
});

test('an unavailable log file does not stop migrations or record creation', async () => {
  const { home, cleanup } = temporaryHome();
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: home });
  try {
    const result = await app.generation.run({
      collectionId: 'default-notes', provider: 'sample', instruction: 'a test', count: 1,
    });
    expect(result.records).toHaveLength(1);
    expect(() => app.logger.list()).toThrow('logs_unavailable');
  } finally {
    app.close();
    cleanup();
  }
});
