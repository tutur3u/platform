import { describe, expect, it, vi } from 'vitest';
import {
  createTasksLocaleResolver,
  prefixedTasksLocale,
} from './client-locale';

describe('prefixedTasksLocale', () => {
  it.each([
    ['/en/ws/boards/b1', 'en'],
    ['/vi/ws?task=1', 'vi'],
    ['/vi', 'vi'],
    ['/ws/boards/b1', null],
    ['/env/ws', null],
    ['/', null],
  ] as const)('reads %s as %s', (path, locale) => {
    expect(prefixedTasksLocale(path)).toBe(locale);
  });
});

describe('createTasksLocaleResolver', () => {
  it('answers prefixed paths in the browser without the server', async () => {
    const load = vi.fn(async () => 'en' as const);
    const resolve = createTasksLocaleResolver(load, () => true);
    await expect(resolve('/vi/ws/tasks')).resolves.toBe('vi');
    await expect(resolve('/en/ws/cycles')).resolves.toBe('en');
    expect(load).not.toHaveBeenCalled();
  });

  it('asks the server once per document for unprefixed paths', async () => {
    const load = vi.fn(async () => 'vi' as const);
    const resolve = createTasksLocaleResolver(load, () => true);
    await expect(resolve('/ws/boards/a')).resolves.toBe('vi');
    await expect(resolve('/ws/cycles')).resolves.toBe('vi');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('retries after a failed lookup', async () => {
    const load = vi
      .fn<(path: string) => Promise<'en' | 'vi'>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce('en');
    const resolve = createTasksLocaleResolver(load, () => true);
    await expect(resolve('/ws/boards/a')).rejects.toThrow('offline');
    await expect(resolve('/ws/boards/a')).resolves.toBe('en');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('resolves every server request through the loader', async () => {
    const load = vi.fn<(path: string) => Promise<'en' | 'vi'>>(
      async () => 'en'
    );
    const resolve = createTasksLocaleResolver(load, () => false);
    await resolve('/vi/ws/tasks');
    await resolve('/ws/tasks');
    await resolve('/ws/tasks');
    expect(load.mock.calls.map(([path]) => path)).toEqual([
      '/vi/ws/tasks',
      '/ws/tasks',
      '/ws/tasks',
    ]);
  });
});
