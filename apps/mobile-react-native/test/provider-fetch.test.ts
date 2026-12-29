// Synthetic addresses only.
import { AuthClient } from '@supabase/auth-js';
import { providerFetch } from '../src/auth/provider-fetch';
import type { Fetch } from '../src/data/request';

const authUrl = 'https://db.example.test/auth/v1';

function build() {
  const sent: string[] = [];
  const fetcher: Fetch = async (url) => {
    sent.push(url);
    return new Response('{}', { status: 200 });
  };
  return { sent, call: providerFetch(authUrl, fetcher) };
}

test.each([
  '/token?grant_type=refresh_token',
  '/factors/11111111-2222-4333-8444-555555555555/challenge',
  '/factors/11111111-2222-4333-8444-555555555555/verify',
  '/logout?scope=local',
])('passes %s', async (path) => {
  const { sent, call } = build();
  await call(authUrl + path, { method: 'POST' });
  expect(sent).toEqual([authUrl + path]);
});

test.each([
  ['password sign-in', 'POST', `${authUrl}/token?grant_type=password`],
  ['code sign-in', 'POST', `${authUrl}/otp`],
  ['sign-up', 'POST', `${authUrl}/signup`],
  ['enrolling a factor', 'POST', `${authUrl}/factors`],
  ['removing a factor', 'DELETE', `${authUrl}/factors/f-1`],
  ['ending every session', 'POST', `${authUrl}/logout?scope=global`],
  ['reading the account', 'GET', `${authUrl}/user`],
  ['changing the account', 'PUT', `${authUrl}/user`],
  ['a changed method', 'GET', `${authUrl}/token?grant_type=refresh_token`],
  ['extra parameters', 'POST', `${authUrl}/logout?scope=local&scope=global`],
  ['a parent path', 'POST', `${authUrl}/factors/../verify`],
  ['the database', 'POST', 'https://db.example.test/rest/v1/tasks'],
  [
    'another host',
    'POST',
    'https://evil.example.test/token?grant_type=refresh_token',
  ],
])('refuses %s', async (_name, method, url) => {
  const { sent, call } = build();
  await expect(call(url, { method })).rejects.toThrow('platform API');
  expect(sent).toEqual([]);
});

test('the auth client cannot sign in around the platform', async () => {
  const { sent, call } = build();
  const client = new AuthClient({
    url: authUrl,
    persistSession: false,
    autoRefreshToken: false,
    fetch: (input, init) => call(String(input), init ?? {}),
  });
  const { data, error } = await client.signInWithPassword({
    email: 'p@example.test',
    password: 'synthetic',
  });
  expect(error).not.toBeNull();
  expect(data.session).toBeNull();
  expect(sent).toEqual([]);
});
