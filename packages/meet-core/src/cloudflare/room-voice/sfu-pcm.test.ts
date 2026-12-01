import { expect, it } from 'vitest';
import { encodeSfuPcm, sfuPcmPayload, toGeminiPcm, toSfuPcm } from './sfu-pcm';

it('extracts Cloudflare PCM while ignoring timing metadata', () => {
  const pcm = new Uint8Array(3840).fill(8);
  const packet = new Uint8Array(4 + encodeSfuPcm(pcm).length);
  packet.set([8, 0, 16, 9]);
  packet.set(encodeSfuPcm(pcm), 4);
  expect(sfuPcmPayload(packet.buffer)).toEqual(pcm);
});

it('rejects truncated, duplicated and oversized packets', () => {
  const packet = encodeSfuPcm(new Uint8Array(4));
  expect(sfuPcmPayload(packet.slice(0, -1).buffer)).toBeUndefined();
  const duplicate = new Uint8Array(packet.length * 2);
  duplicate.set(packet);
  duplicate.set(packet, packet.length);
  expect(sfuPcmPayload(duplicate.buffer)).toBeUndefined();
  expect(sfuPcmPayload(new ArrayBuffer(32 * 1024 + 1))).toBeUndefined();
});

it('downmixes signed little-endian PCM and converts Gemini audio for the SFU', () => {
  const input = new DataView(new ArrayBuffer(12));
  [-12, -6, 0, 6, 12, 18].forEach((sample, index) =>
    input.setInt16(index * 2, sample, true)
  );
  expect(toGeminiPcm(new Uint8Array(input.buffer))).toEqual(
    Uint8Array.of(3, 0)
  );
  expect(toSfuPcm(Uint8Array.of(253, 255))).toEqual(
    Uint8Array.of(253, 255, 253, 255, 253, 255, 253, 255)
  );
});
