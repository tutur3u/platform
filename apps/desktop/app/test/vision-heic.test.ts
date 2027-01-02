import assert from 'node:assert/strict';
import test from 'node:test';
import { convertHeic } from '../src/main/vision/heic.ts';
import { PHOTO } from '../src/shared/vision/board.ts';
import { isHeic } from '../src/shared/vision/heic.ts';

/**
 * Made up: 64 by 48, to be turned upright, with a place and the camera "Made-up
 * camera" in it.
 */
const FILE = Buffer.from(
  `
AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAABw21ldGEAAAAAAAAAIW
hkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAAB
AAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAA4aWluZgAAAAAAAgAAABVpbmZlAgAAAA
ABAABodmMxAAAAABVpbmZlAgAAAQACAABFeGlmAAAAABppcmVmAAAAAAAAAA5jZHNjAAIA
AQABAAAA5mlwcnAAAADFaXBjbwAAABNjb2xybmNseAACAAIABoAAAAAMY2xsaQDLAEAAAA
AUaXNwZQAAAAAAAABAAAAAMAAAAAlpcm90AwAAABBwaXhpAAAAAAMICAgAAABxaHZjQwED
cAAAALAAAAAAAB7wAPz9+PgAAAsDoAABABdAAQwB//8DcAAAAwCwAAADAAADAB5wJKEAAQ
AjQgEBA3AAAAMAsAAAAwAAAwAeoBQgQcGMTiHuRZVNwICBgCCiAAEACUQBwGEiyEBTJAAA
ABlpcG1hAAAAAAAAAAEAAQaBAgMFhoQAAAAsaWxvYwAAAABEAAACAAEAAAABAAACnQAAAF
UAAgAAAAEAAAH3AAAApgAAAAFtZGF0AAAAAAAAAQsAAAAGRXhpZgAATU0AKgAAAAgAAgEQ
AAIAAAAPAAAAJoglAAQAAAABAAAANgAAAABNYWRlLXVwIGNhbWVyYQAAAAQAAQACAAAAAk
4AAAAAAgAFAAAAAwAAAGwAAwACAAAAAkUAAAAABAAFAAAAAwAAAIQAAAAAAAAADAAAAAEA
AAAeAAAAAQAAAAAAAABkAAAALQAAAAEAAAAPAAAAAQAAAAAAAABkAAAAUSgBr6NX87TTs7
SO/ll4hX1d9oB36op3UvRNwl29/jDcPrHNkMGP4DUcyAg6zkdzodSdAUzYTeQeznF+y/MW
vi9MwGgwlFRsh5SfEfab8UHUsw==
`,
  'base64'
);
const onMac = { skip: process.platform !== 'darwin' && 'macOS converts it' };

test('a HEIC file is known by what is in it', () => {
  assert.ok(isHeic(FILE));
  assert.ok(!isHeic(FILE.subarray(0, 10)));
  assert.ok(!isHeic(Buffer.from('\0\0\0\x20ftypisom', 'latin1')));
  assert.ok(!isHeic(Buffer.from('photo.heic')));
});

test(
  'macOS makes an upright JPEG without place and camera',
  onMac,
  async () => {
    assert.ok(FILE.includes('Made-up camera'));
    const answer = await convertHeic(FILE);
    assert.ok('bytes' in answer, JSON.stringify(answer));
    const jpeg = Buffer.from(answer.bytes);
    assert.equal(jpeg.toString('hex', 0, 3), 'ffd8ff');
    assert.ok(!jpeg.includes('Made-up camera'));
    assert.ok(!jpeg.includes('GPS'));
    // The part with the size: its height and width are 64 and 48 now.
    assert.ok(jpeg.includes(Buffer.from([0xff, 0xc0, 0, 17, 8, 0, 64, 0, 48])));
  }
);

test(
  'a damaged photo, or one with too many pixels, is refused',
  onMac,
  async () => {
    // It ends before its size. With a size and half a picture, some versions
    // of macOS draw what is there.
    assert.deepEqual(await convertHeic(FILE.subarray(0, 300)), {
      why: 'unreadable',
    });
    // Its head says 60,000 by 60,000.
    const large = Buffer.from(FILE);
    const size = large.indexOf('ispe') + 8;
    large.writeUInt32BE(60_000, size);
    large.writeUInt32BE(60_000, size + 4);
    assert.ok(60_000 ** 2 > PHOTO.pixels);
    assert.ok('why' in (await convertHeic(large)));
  }
);
