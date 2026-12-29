/**
 * Reads the encrypted Hive 2 files the Flutter app keeps on the device.
 *
 * The reader never writes. A file it cannot read completely is reported as
 * damaged with the entries before the damage, so the caller can keep the
 * original instead of treating it as empty.
 */
export type HiveValue =
  | null
  | number
  | boolean
  | string
  | Uint8Array
  | HiveValue[]
  | Map<HiveValue, HiveValue>;

export type HiveCrypto = {
  sha256(data: Uint8Array): Uint8Array;
  /** AES-256-CBC with PKCS7 padding. Throws when the padding is wrong. */
  decryptAesCbc(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array;
};

export type HiveBox = {
  entries: Map<string | number, HiveValue>;
  /** Byte offset of the first unreadable frame, or null when all were read. */
  damagedAt: number | null;
};

const IV_LENGTH = 16;
const MIN_FRAME_LENGTH = 8;
const utf8 = new TextDecoder('utf-8', { fatal: true });

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) {
    value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  return value;
});

function crc32(bytes: Uint8Array, seed = 0): number {
  let crc = ~seed >>> 0;
  for (const byte of bytes) {
    crc = ((crcTable[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8)) >>> 0;
  }
  return ~crc >>> 0;
}

class Reader {
  private offset = 0;
  private readonly bytes: Uint8Array;
  private readonly view: DataView;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining() {
    return this.bytes.length - this.offset;
  }

  take(length: number): Uint8Array {
    if (length > this.remaining) throw new Error('Hive value is cut off');
    this.offset += length;
    return this.bytes.subarray(this.offset - length, this.offset);
  }

  byte(): number {
    return this.take(1)[0] as number;
  }

  uint32(): number {
    this.take(4);
    return this.view.getUint32(this.offset - 4, true);
  }

  double(): number {
    this.take(8);
    return this.view.getFloat64(this.offset - 8, true);
  }

  text(length = this.uint32()): string {
    return utf8.decode(this.take(length));
  }

  key(): string | number {
    const type = this.byte();
    if (type === 0) return this.uint32();
    if (type === 1) return this.text(this.byte());
    throw new Error(`Unknown Hive key type ${type}`);
  }

  private list<T>(item: () => T): T[] {
    const length = this.uint32();
    const result: T[] = [];
    for (let index = 0; index < length; index++) result.push(item());
    return result;
  }

  value(): HiveValue {
    const type = this.byte();
    switch (type) {
      case 0:
        return null;
      // Hive stores whole numbers as doubles too.
      case 1:
      case 2:
        return this.double();
      case 3:
        return this.byte() > 0;
      case 4:
        return this.text();
      case 5:
        return this.take(this.uint32()).slice();
      case 6:
      case 7:
        return this.list(() => this.double());
      case 8:
        return this.list(() => this.byte() > 0);
      case 9:
        return this.list(() => this.text());
      case 10:
        return this.list(() => this.value());
      case 11: {
        const length = this.uint32();
        const result = new Map<HiveValue, HiveValue>();
        for (let index = 0; index < length; index++) {
          const key = this.value();
          result.set(key, this.value());
        }
        return result;
      }
      default:
        throw new Error(`Unknown Hive value type ${type}`);
    }
  }
}

export function readHiveBox(
  file: Uint8Array,
  key: Uint8Array,
  crypto: HiveCrypto
): HiveBox {
  if (key.length !== 32) throw new Error('A Hive key has 32 bytes');
  const seed = crc32(crypto.sha256(key));
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const entries: HiveBox['entries'] = new Map();

  let offset = 0;
  while (offset < file.length) {
    if (file.length - offset < 4) return { entries, damagedAt: offset };
    const length = view.getUint32(offset, true);
    if (length < MIN_FRAME_LENGTH || length > file.length - offset) {
      return { entries, damagedAt: offset };
    }
    const crcOffset = offset + length - 4;
    // The checksum is seeded with the key, so a wrong key fails here as well.
    if (
      crc32(file.subarray(offset, crcOffset), seed) !==
      view.getUint32(crcOffset, true)
    ) {
      return { entries, damagedAt: offset };
    }

    try {
      const frame = new Reader(file.subarray(offset + 4, crcOffset));
      const entryKey = frame.key();
      if (frame.remaining === 0) {
        entries.delete(entryKey);
      } else {
        const iv = frame.take(IV_LENGTH);
        const data = frame.take(frame.remaining);
        const plain = crypto.decryptAesCbc(key, iv, data);
        const reader = new Reader(plain);
        const value = reader.value();
        if (reader.remaining !== 0) return { entries, damagedAt: offset };
        entries.set(entryKey, value);
      }
    } catch {
      return { entries, damagedAt: offset };
    }
    offset += length;
  }
  return { entries, damagedAt: null };
}
