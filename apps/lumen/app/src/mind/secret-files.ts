import { createHash } from 'node:crypto';
import type { Store } from '../db/store';

/** Why a file was not opened: its name says that it may hold passwords or keys. The text in it is never looked at to tell. */
export const SECRET = 'mind_secret';

/** Kinds of files made to hold keys or passwords. */
const TYPES = new Set([
  'env', 'pem', 'key', 'p8', 'p12', 'pfx', 'ppk', 'pkcs12', 'jks', 'keystore',
  'kdb', 'kdbx', 'keychain', 'keychain-db', '1pif', '1pux', 'opvault', 'agilekeychain', 'psafe3',
]);
/** Names that mean it wherever they stand, also between other words. */
const WORDS = [
  'password', 'passwords', 'passwd', 'passphrase', 'passphrases', 'credential', 'credentials',
  'api key', 'api keys', 'apikey', 'apikeys', 'secret key', 'secret keys', 'private key', 'private keys', 'access key', 'access keys',
  'access token', 'access tokens', 'api token', 'api tokens', 'auth token', 'auth tokens', 'bearer token', 'github token', 'service account', 'recovery code', 'recovery codes', 'recovery key', 'backup code', 'backup codes',
  'recovery phrase', 'seed phrase', 'id rsa', 'id dsa', 'id ecdsa', 'id ed25519', 'client secret',
  'mật khẩu', 'mat khau', 'mã khôi phục', 'ma khoi phuc', 'mã dự phòng', 'ma du phong', 'khóa api', 'khoá api', 'khoa api', 'khóa bí mật', 'khoá bí mật', 'khoa bi mat',
];
/** Everyday words too, so they count only when they are the whole name. */
const ALONE = ['secret', 'secrets', 'token', 'tokens'];
/** What password managers call the files they export. */
const EXPORTS = /^(bitwarden|1password|lastpass|keepass(xc)?|dashlane|nordpass|enpass|roboform|proton ?pass)\b.*\.(csv|json|xml|txt|zip|html?)$/;

/** Whether the name or type of a file says that it may hold passwords or keys. */
export function secretName(path: string) {
  const name = path.slice(path.lastIndexOf('/') + 1).normalize('NFC').toLowerCase();
  const dot = name.lastIndexOf('.');
  if (TYPES.has(name.slice(dot + 1)) && dot >= 0) return true;
  const spaced = name.replace(/[_-]+/g, ' ');
  if (EXPORTS.test(spaced)) return true;
  const own = dot > 0 ? name.slice(0, dot) : name;
  const words = own.match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '';
  // "password1" and "token 2024" mean the same without their numbers. "1Password" is a name of its own.
  const letters = words.replace(/(?<=\p{L})\p{N}+(?= |$)|(?<= |^)\p{N}+(?= |$)/gu, '').replace(/ +/g, ' ').trim();
  if ([words, letters].some((text) => WORDS.some((word) => ` ${text} `.includes(` ${word} `)))) return true;
  // Joined to other words as in "secrets.prod.txt" or "client_secret.json", but not "The secret garden.txt".
  return ALONE.includes(letters) || /(^|[._-])secrets?([._-]|$)/.test(name);
}

const setting = (id: string) => `mind.allowed.${id}`;
const mark = (path: string) => createHash('sha256').update(path).digest('hex').slice(0, 32);

/**
 * The files of a source that the person let Lumen read in spite of their name. Kept as hashes, so no name stays here when a
 * file goes. One that was taken back keeps its hash with a minus sign, so the page does not say that it was never opened.
 */
export class Allowed {
  private readonly marks: Set<string>;
  constructor(private readonly store: Store, private readonly id: string) {
    this.marks = new Set(JSON.parse(store.getSetting(setting(id)) ?? '[]') as string[]);
  }
  has(path: string) { return this.marks.has(mark(path)); }
  /** Whether the person let it in once and took that back. */
  once(path: string) { return this.marks.has(`-${mark(path)}`); }
  /** Whether Lumen leaves this file closed. */
  held(path: string) { return secretName(path) && !this.has(path); }
  set(path: string, allowed: boolean) {
    const had = this.marks.delete(mark(path)) || this.marks.delete(`-${mark(path)}`);
    if (allowed || had) this.marks.add(`${allowed ? '' : '-'}${mark(path)}`);
    this.store.setSetting(setting(this.id), this.marks.size ? JSON.stringify([...this.marks]) : null);
  }
}
export const forgetAllowed = (store: Store, id: string) => store.setSetting(setting(id), null);
