import { expect, it } from 'vitest';
import { isR2Precondition, r2PutIfAbsent } from './r2-conditional-put';

it('refuses to overwrite an R2 object unless the caller asked to upsert', () => {
  expect(r2PutIfAbsent(false)).toEqual({ IfNoneMatch: '*' });
  expect(r2PutIfAbsent(undefined)).toEqual({ IfNoneMatch: '*' });
  expect(r2PutIfAbsent(true)).toEqual({});
  expect(isR2Precondition({ name: 'PreconditionFailed' })).toBe(true);
  expect(isR2Precondition({ $metadata: { httpStatusCode: 412 } })).toBe(true);
  expect(isR2Precondition(new Error('network'))).toBe(false);
});
