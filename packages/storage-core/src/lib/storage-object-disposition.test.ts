import { expect, it } from 'vitest';
import {
  r2SignedReadOverrides,
  storageObjectForcesAttachment,
} from './storage-object-disposition';

it('signs active content as an attachment and leaves images inline', () => {
  for (const contentType of [
    'text/html',
    'image/svg+xml',
    'text/xml',
    'application/xml',
    'text/html; charset=utf-8',
  ]) {
    expect(storageObjectForcesAttachment(contentType)).toBe(true);
    expect(r2SignedReadOverrides(contentType)).toEqual({
      ResponseContentType: contentType,
      ResponseContentDisposition: 'attachment',
    });
  }
  expect(r2SignedReadOverrides('image/png')).toEqual({
    ResponseContentType: 'image/png',
  });
  expect(r2SignedReadOverrides(undefined)).toEqual({});
});
