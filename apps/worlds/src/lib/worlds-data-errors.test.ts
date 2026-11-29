import { expect, it, vi } from 'vitest';
import {
  sanitizeRejections,
  WorldsDataRequestError,
  WorldsDataUnavailableError,
} from './worlds-data-errors.ts';

it('forwards arguments and preserves successful response identity', async () => {
  const response = { result: 'ok' };
  const load = vi.fn(async (_id: string, _limit: number) => response);
  const wrapped = sanitizeRejections({ load });
  await expect(wrapped.load('fixture', 10)).resolves.toBe(response);
  expect(load).toHaveBeenCalledExactlyOnceWith('fixture', 10);
});

it.each([new WorldsDataUnavailableError(), new WorldsDataRequestError(503)])(
  'preserves a typed Worlds error',
  async (error) => {
    const wrapped = sanitizeRejections({ load: () => Promise.reject(error) });
    await expect(wrapped.load()).rejects.toBe(error);
  }
);

it.each([null, '503', 502.1, 99, 600, NaN, Infinity, 503])(
  'preserves only valid HTTP status numbers (%s)',
  async (status) => {
    const wrapped = sanitizeRejections({
      load: () =>
        Promise.reject({
          status,
          message: 'private response',
          body: 'private body',
        }),
    });
    await expect(wrapped.load()).rejects.toMatchObject({
      name: 'WorldsDataRequestError',
      message: 'Worlds platform request failed',
      status: status === 503 ? 503 : null,
    });
    await wrapped.load().catch((error: unknown) => {
      expect(error).not.toHaveProperty('body');
      expect(error).not.toHaveProperty('cause');
    });
  }
);

it('sanitizes a rejection whose status cannot be read', async () => {
  const wrapped = sanitizeRejections({
    load() {
      return Promise.reject({
        get status() {
          throw new Error('private accessor detail');
        },
      });
    },
  });
  await expect(wrapped.load()).rejects.toMatchObject({
    message: 'Worlds platform request failed',
    status: null,
  });
});
