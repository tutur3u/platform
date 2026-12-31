// Synthetic addresses only.
import { missingForRelease, pictureHosts, readEnv } from '../src/config/env';

const complete = {
  supabaseUrl: 'https://db.example.test',
  supabasePublishableKey: 'synthetic',
  apiBaseUrl: 'https://platform.example.test',
  turnstileSiteKey: 'synthetic',
  turnstileBaseUrl: 'https://check.example.test',
};

test('a complete release has its values and the defaults of the apps', () => {
  const env = readEnv(complete, true);
  expect(env).toMatchObject(complete);
  expect(env.tasksBaseUrl).toBe('https://tasks.tuturuuu.com');
  expect(env.financeBaseUrl).toBe('https://finance.tuturuuu.com');
  expect(env.calendarBaseUrl).toBe('https://calendar.tuturuuu.com');
  expect(missingForRelease(env)).toEqual([]);
});

test('pictures come from the storage of the server and its public copy', () => {
  expect(pictureHosts(readEnv(complete, true))).toEqual([
    'db.example.test',
    'cdn.tuturuuu.com',
  ]);
  expect(pictureHosts(readEnv(undefined, true))).toEqual(['cdn.tuturuuu.com']);
});

test('a release never falls back to a local service', () => {
  expect(JSON.stringify(readEnv(undefined, true))).not.toContain('127.0.0.1');
  expect(missingForRelease(readEnv(undefined, true))).toEqual([
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    'TURNSTILE_SITE_KEY',
    'TURNSTILE_BASE_URL',
  ]);
});

test('unencrypted addresses are refused', () => {
  const insecure = Object.fromEntries(
    Object.entries({
      ...complete,
      tasksBaseUrl: 'https://t.example.test',
      financeBaseUrl: 'https://f.example.test',
      calendarBaseUrl: 'https://c.example.test',
    }).map(([name, value]) => [name, value.replace('https:', 'http:')])
  );
  expect(missingForRelease(readEnv(insecure, true))).toEqual([
    'NEXT_PUBLIC_SUPABASE_URL',
    'API_BASE_URL',
    'TASKS_BASE_URL',
    'FINANCE_BASE_URL',
    'CALENDAR_BASE_URL',
    'TURNSTILE_BASE_URL',
  ]);
});
