import { PLAYGROUND_LANGUAGES } from '@tuturuuu/types/primitives/playgrounds';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PLAYGROUND_PROJECT_LIMIT,
  PROGRAMMING_HOST_ACCESS_REQUIRED,
} from '../lib/programming-access-codes';
import { createRoomPlayground } from './programming-create';

const { AccountServiceError, mocks } = vi.hoisted(() => ({
  // The real module opens an admin client; only its error class is used here.
  AccountServiceError: class extends Error {
    constructor(readonly status: number) {
      super('Account request failed');
    }
  },
  mocks: { create: vi.fn() },
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/utils/account-benefits-server', () => ({
  AccountServiceError,
}));
vi.mock('@tuturuuu/storage-core/playground-service', () => ({
  createPlayground: mocks.create,
}));
vi.mock('../lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      readonly status: number,
      message: string,
      readonly code?: string
    ) {
      super(message);
    }
  },
}));

beforeEach(() => {
  mocks.create.mockReset();
});

describe('createRoomPlayground', () => {
  it.each(PLAYGROUND_LANGUAGES)('creates a %s playground', async (language) => {
    mocks.create.mockResolvedValue({ id: `new-${language}` });
    await expect(
      createRoomPlayground('host', { name: 'Room', language }, 'meeting', {
        empty: false,
      })
    ).resolves.toEqual({ id: `new-${language}` });
    expect(mocks.create).toHaveBeenCalledWith(
      'host',
      { name: 'Room', language },
      'meeting',
      { empty: false }
    );
  });

  it('names the account playground limit', async () => {
    mocks.create.mockRejectedValue(new AccountServiceError(400));
    await expect(
      createRoomPlayground(
        'host',
        { name: 'Room', language: 'cpp' },
        'meeting',
        {
          empty: false,
        }
      )
    ).rejects.toMatchObject({ status: 409, code: PLAYGROUND_PROJECT_LIMIT });
  });

  it('names missing playground access', async () => {
    mocks.create.mockRejectedValue(new AccountServiceError(403));
    await expect(
      createRoomPlayground(
        'host',
        { name: 'Room', language: 'cpp' },
        undefined,
        {}
      )
    ).rejects.toMatchObject({
      status: 403,
      code: PROGRAMMING_HOST_ACCESS_REQUIRED,
    });
  });

  it('rejects invalid input before creating anything', async () => {
    await expect(
      createRoomPlayground(
        'host',
        { name: ' ', language: 'cobol' as never },
        undefined,
        {}
      )
    ).rejects.toThrow();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('passes other failures through unchanged', async () => {
    const failure = new AccountServiceError(500);
    mocks.create.mockRejectedValue(failure);
    await expect(
      createRoomPlayground(
        'host',
        { name: 'Room', language: 'cpp' },
        undefined,
        {}
      )
    ).rejects.toBe(failure);
  });
});
