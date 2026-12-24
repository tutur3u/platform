import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, fsync, ftruncateSync, openSync, readSync, rmSync, writeSync } from 'node:fs';
import { LumenError } from '../errors';

/**
 * A file that grows piece by piece and is encrypted from its first byte. The construction is the one
 * of age (STREAM) with AES-256-GCM:
 *
 *   header: 8 bytes "LUMENAU1", 8 bytes that name the key, 32 random bytes
 *   piece:  4 bytes length, that many encrypted bytes, 16 bytes tag
 *
 * Every file has a key of its own: HKDF-SHA256 of the key in the Keychain, the random bytes and the name of
 * the file. The nonce is the number of the piece and a last byte that is 1 only for the final piece, so a
 * piece that was moved, left out, or taken from another file does not open, and a file that was cut
 * short is seen to be. The header and the length are authenticated with every piece.
 */
const MAGIC = Buffer.from('LUMENAU1');
const HEADER = 48;
const TAG = 16;
/** One piece holds at most this much. A length above it is damage, not a reason to make room for it. */
export const PIECE_BYTES = 4 * 1024 * 1024;
const FLAGS = process.platform === 'win32' ? 0 : constants.O_NOFOLLOW;

/** Says which key a file needs without saying anything about the key. */
export const keyName = (key: Uint8Array) => createHash('sha256').update('lumen-voice-key-name/1').update(key).digest().subarray(0, 8);

const fileKey = (key: Uint8Array, header: Buffer, id: string) =>
  Buffer.from(hkdfSync('sha256', key, header.subarray(16), `lumen-voice-recording/1/${id}`, 32));

function nonce(piece: number, last: boolean) {
  const value = Buffer.alloc(12);
  value.writeUIntBE(piece, 5, 6);
  value[11] = last ? 1 : 0;
  return value;
}
function length(bytes: number) {
  const value = Buffer.alloc(4);
  value.writeUInt32BE(bytes);
  return value;
}

export class SealedWriter {
  private readonly file: number;
  private readonly header: Buffer;
  private readonly key: Buffer;
  private piece = 0;
  private at = HEADER;
  private open = true;

  /** Makes the file. It never writes into one that exists. */
  constructor(readonly path: string, key: Uint8Array, readonly id: string) {
    this.header = Buffer.concat([MAGIC, keyName(key), randomBytes(32)]);
    this.key = fileKey(key, this.header, id);
    this.file = openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_RDWR | FLAGS, 0o600);
    try {
      this.put(this.header, 0);
    } catch (error) {
      closeSync(this.file);
      rmSync(path, { force: true });
      throw error;
    }
  }

  private put(bytes: Buffer, at: number) {
    for (let done = 0; done < bytes.length;) done += writeSync(this.file, bytes, done, bytes.length - done, at + done);
  }

  /**
   * Where the piece begins, for `read`. When this throws, the piece is not in the file, and the file takes no other: a
   * second piece with the same number and key would tell both of them to whoever saw the first.
   */
  add(bytes: Uint8Array, last = false) {
    if (!this.open || bytes.length > PIECE_BYTES) throw new LumenError('voice_recording_damaged', 500);
    const size = length(bytes.length);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce(this.piece, last));
    cipher.setAAD(Buffer.concat([this.header, size]));
    const sealed = Buffer.concat([size, cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
    const begins = this.at;
    this.open = false;
    try {
      this.put(sealed, begins);
    } catch (error) {
      try { ftruncateSync(this.file, begins); } catch { /* Half a piece does not open, so nothing takes it for sound. */ }
      throw error;
    }
    this.at += sealed.length;
    this.piece += 1;
    this.open = !last;
    // Not waited for: a slow disk must not hold up the microphone. What it has not taken yet is lost only with the power.
    fsync(this.file, () => {});
    return begins;
  }

  read(piece: number, at: number) {
    return openPiece(this.file, this.header, this.key, piece, at).bytes;
  }

  close() {
    this.open = false;
    closeSync(this.file);
  }
}

function readAll(file: number, size: number, at: number) {
  const bytes = Buffer.alloc(size);
  let done = 0;
  while (done < size) {
    const got = readSync(file, bytes, done, size - done, at + done);
    if (!got) break;
    done += got;
  }
  return bytes.subarray(0, done);
}

const damaged = () => new LumenError('voice_recording_damaged', 422);

function openPiece(file: number, header: Buffer, key: Buffer, piece: number, at: number) {
  const size = readAll(file, 4, at);
  if (size.length < 4) throw damaged();
  const bytes = size.readUInt32BE();
  if (bytes > PIECE_BYTES) throw damaged();
  const sealed = readAll(file, bytes + TAG, at + 4);
  if (sealed.length < bytes + TAG) throw damaged();
  for (const last of [false, true]) {
    const cipher = createDecipheriv('aes-256-gcm', key, nonce(piece, last), { authTagLength: TAG });
    cipher.setAAD(Buffer.concat([header, size]));
    cipher.setAuthTag(sealed.subarray(bytes));
    const plain = cipher.update(sealed.subarray(0, bytes));
    try {
      cipher.final();
    } catch {
      continue;
    }
    return { bytes: plain, last, next: at + 4 + bytes + TAG };
  }
  throw damaged();
}

export class SealedReader {
  private readonly file: number;
  private readonly header: Buffer;
  private readonly key: Buffer;

  constructor(path: string, key: Uint8Array | undefined, id: string) {
    this.file = openSync(path, constants.O_RDONLY | FLAGS);
    try {
      this.header = readAll(this.file, HEADER, 0);
      if (!fstatSync(this.file).isFile() || this.header.length < HEADER || !this.header.subarray(0, 8).equals(MAGIC)) throw damaged();
      if (!key || !this.header.subarray(8, 16).equals(keyName(key))) throw new LumenError('voice_key_gone', 409);
      this.key = fileKey(key, this.header, id);
    } catch (error) {
      closeSync(this.file);
      throw error;
    }
  }

  /**
   * Every piece up to the first that does not open. `whole` is false when the file ends before its final
   * piece: Lumen ended while it was written, or something changed it. Nothing behind such a place is used, and `rest`
   * says how many bytes that is.
   */
  pieces() {
    const found: { at: number; bytes: number }[] = [];
    for (let at = HEADER; ;) {
      try {
        const { bytes, last, next } = openPiece(this.file, this.header, this.key, found.length, at);
        found.push({ at, bytes: bytes.length });
        if (last) return { found, whole: fstatSync(this.file).size === next, rest: fstatSync(this.file).size - next };
        at = next;
      } catch {
        return { found, whole: false, rest: Math.max(0, fstatSync(this.file).size - at) };
      }
    }
  }

  read(piece: number, at: number) {
    return openPiece(this.file, this.header, this.key, piece, at).bytes;
  }

  close() { closeSync(this.file); }
}
