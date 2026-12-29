import { createDecipheriv, createHash } from 'node:crypto';
import { type HiveCrypto } from '../../src/flutter-upgrade/hive-reader';
import fixture from './hive-box.json';

const bytes = (base64: string) =>
  Uint8Array.from(Buffer.from(base64, 'base64'));
export const key = Uint8Array.from(
  { length: 32 },
  (_, index) => (index * 7) % 256
);
export const guest = bytes(fixture.guest);
export const file = bytes(fixture.file);

export const crypto: HiveCrypto = {
  sha256: (data) => Uint8Array.from(createHash('sha256').update(data).digest()),
  decryptAesCbc: (secret, iv, data) => {
    const cipher = createDecipheriv('aes-256-cbc', secret, iv);
    return Uint8Array.from(
      Buffer.concat([cipher.update(Buffer.from(data)), cipher.final()])
    );
  },
};
