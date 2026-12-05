import { expect, test } from 'vitest';
import { inferenceBaseUrl, isLoopbackHostname } from '../src';

test('plain http is accepted only on loopback hosts', () => {
  expect(inferenceBaseUrl('https://gateway.example.invalid/v1/')).toBe(
    'https://gateway.example.invalid/v1'
  );
  for (const url of [
    'http://127.0.0.1:8000/v1',
    'http://localhost:8000/v1',
    'http://[::1]:8000/v1',
  ])
    expect(inferenceBaseUrl(url), url).toBe(url);
  for (const url of [
    'http://10.0.0.5/v1',
    'http://gpu.lan/v1',
    'http://127.0.0.1.example.invalid/v1',
    'http://localhost.example.invalid/v1',
    'http://[::2]/v1',
    'ftp://127.0.0.1/v1',
    'file:///etc/passwd',
    'not a url',
  ])
    expect(inferenceBaseUrl(url), url).toBeNull();
  expect(isLoopbackHostname('[::1]')).toBe(true);
  expect(isLoopbackHostname('LOCALHOST')).toBe(true);
  expect(isLoopbackHostname('128.0.0.1')).toBe(false);
});

test('credentials, a query or a fragment are refused, including a bare ? or #', () => {
  for (const url of [
    'https://user@gateway.example.invalid/v1',
    'https://:secret@gateway.example.invalid/v1',
    'https://gateway.example.invalid/v1?token=1',
    'https://gateway.example.invalid/v1#frag',
    'https://gateway.example.invalid/v1?',
    'https://gateway.example.invalid/v1#',
    'https://gateway.example.invalid/v1?#',
    'http://127.0.0.1:8000/v1?',
    'http://127.0.0.1:8000/v1#',
  ])
    expect(inferenceBaseUrl(url), url).toBeNull();
});
