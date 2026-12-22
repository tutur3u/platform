import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { Logger } from '../src/logs/logger';
import { temporaryHome } from './helpers';

function runLogs(home: string, ...options: string[]) {
  return Bun.spawn([process.execPath, 'src/cli.ts', 'logs', ...options], {
    cwd: join(import.meta.dir, '..'),
    env: { ...process.env, LUMEN_HOME: home, LUMEN_KEYCHAIN: 'off' },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
}

test('the CLI filters the log and writes either plain lines or JSONL', async () => {
  const { home, cleanup } = temporaryHome();
  const logger = new Logger(join(home, 'logs.db'), { now: () => 1_000 });
  try {
    logger.log('info', 'ai', 'ask', 'A completed request');
    logger.log('warn', 'ai', 'generate', 'Provider busy');
    logger.log('error', 'server', 'dispatch', 'internal_error');
    const command = runLogs(home, '--level', 'warn', '--source', 'ai', '--search', 'busy', '--limit', '1');
    expect(await new Response(command.stdout).text()).toBe('1970-01-01T00:00:01.000Z warn ai generate Provider busy\n');
    expect(await command.exited).toBe(0);

    const json = runLogs(home, '--json', '--limit', '1');
    expect(JSON.parse(await new Response(json.stdout).text())).toMatchObject({
      id: 3, ts: 1_000, level: 'error', source: 'server', event: 'dispatch', message: 'internal_error', data: null,
    });
    expect(await json.exited).toBe(0);
  } finally {
    logger.close();
    cleanup();
  }
});

test('the CLI follows new entries in order through a clear', async () => {
  const { home, cleanup } = temporaryHome();
  const logger = new Logger(join(home, 'logs.db'));
  logger.log('info', 'app', 'first', 'First');
  const child = runLogs(home, '--json', '--follow', '--limit', '1');
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let nextLine = '';
  const line = async () => {
    while (!nextLine.includes('\n')) {
      const { done, value } = await reader.read();
      if (done) throw new Error('Log follower exited too early');
      nextLine += decoder.decode(value, { stream: true });
    }
    const newline = nextLine.indexOf('\n');
    const result = JSON.parse(nextLine.slice(0, newline));
    nextLine = nextLine.slice(newline + 1);
    return result;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('No new log entry within five seconds')), 5000);
    });
    expect((await Promise.race([line(), timeout])).event).toBe('first');
    logger.clear();
    logger.log('info', 'app', 'second', 'Second');
    logger.log('info', 'app', 'third', 'Third');
    expect((await Promise.race([line(), timeout])).event).toBe('second');
    expect((await Promise.race([line(), timeout])).event).toBe('third');
  } finally {
    clearTimeout(timer);
    child.kill();
    await child.exited;
    await reader.cancel().catch(() => {});
    logger.close();
    cleanup();
  }
}, 8_000);
