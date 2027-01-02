import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isThere } from './disk.ts';

/** What `safeStorage` offers; its own key is in the macOS Keychain. */
export type Keychain = {
  encryptStringAsync(text: string): Promise<Buffer>;
  decryptStringAsync(sealed: Buffer): Promise<{ result: string }>;
};

/** macOS did not open the key. Only a restart of the app asks again. */
export class KeychainRefused extends Error {}

export type FoundKey =
  | { state: 'good'; key: Buffer }
  | { state: 'missing' | 'damaged' | 'refused' | 'foreign' };

const HEAD = Buffer.from('Tuturuuu This Mac key 1\n');
const MARK = 'tuturuuu-this-mac';
const VERSION = 1;
/** Electron's text when the Keychain answered and the key did not fit. */
const DOES_NOT_FIT = /^Error while decrypting the ciphertext\b/;

const digest = (value: string | Buffer) =>
  createHash('sha256').update(value).digest();

export const newKey = (): Buffer => randomBytes(32);

function inside(key: Buffer): string {
  const content = [MARK, VERSION, key.toString('base64')];
  const check = digest(JSON.stringify(content)).toString('hex');
  return JSON.stringify([...content, check]);
}

function keyFrom(text: string): Buffer | null {
  try {
    const parts: unknown = JSON.parse(text);
    if (!Array.isArray(parts) || parts.length !== 4) return null;
    const key = Buffer.from(String(parts[2]), 'base64');
    return key.length === 32 && inside(key) === text ? key : null;
  } catch {
    return null;
  }
}

/**
 * Encrypts the key and decrypts it again. Only this proves that the Keychain
 * works: Electron's own answer stays "available" after a refusal.
 */
export async function sealKey(
  key: Buffer,
  keychain: Keychain
): Promise<Buffer> {
  try {
    const sealed = await keychain.encryptStringAsync(inside(key));
    const { result } = await keychain.decryptStringAsync(sealed);
    if (!keyFrom(result)?.equals(key)) throw new Error('not the same key');
    // The plain checksum tells a damaged file from a foreign Keychain.
    return Buffer.concat([HEAD, digest(sealed), sealed]);
  } catch (error) {
    throw new KeychainRefused('The Keychain did not work', { cause: error });
  }
}

/** A key file whose form this app doesn't know. It is not ours to replace. */
export function isLaterKey(path: string): boolean {
  if (!isThere(path)) return false;
  const [, form] =
    /^Tuturuuu This Mac key (\d{1,6})\n/.exec(
      readFileSync(path).toString('latin1', 0, 40)
    ) ?? [];
  return form !== undefined && Number(form) > VERSION;
}

/** Throws if the file is there and can't be read. */
export async function readKey(
  path: string,
  keychain: Keychain
): Promise<FoundKey> {
  if (!isThere(path)) return { state: 'missing' };
  const file = readFileSync(path);
  const sealed = file.subarray(HEAD.length + 32);
  if (
    sealed.length === 0 ||
    !file.subarray(0, HEAD.length).equals(HEAD) ||
    !file.subarray(HEAD.length, HEAD.length + 32).equals(digest(sealed))
  )
    return { state: 'damaged' };
  let text: string;
  try {
    ({ result: text } = await keychain.decryptStringAsync(sealed));
  } catch (error) {
    // A text we don't know is taken for a refusal: a restart costs nothing,
    // while "another Keychain" would suggest that the data is lost.
    const answered = DOES_NOT_FIT.test((error as Error)?.message ?? '');
    return { state: answered ? 'foreign' : 'refused' };
  }
  const key = keyFrom(text);
  return key ? { state: 'good', key } : { state: 'foreign' };
}
