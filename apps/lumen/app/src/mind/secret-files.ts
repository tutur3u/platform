import type { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import type { Store } from '../db/store';
import type { FoundFile } from './files';
import type { FileRow } from './moved-files';
import { technical } from './not-needed';

/** Why a file was not opened: its name says that it may hold passwords or keys. The text in it is never looked at to tell. */
export const SECRET = 'mind_secret';

/** Kinds of files made to hold keys or passwords. */
const TYPES = new Set([
  'env', 'pem', 'key', 'p8', 'p12', 'pfx', 'ppk', 'pkcs12', 'jks', 'keystore',
  'kdb', 'kdbx', 'keychain', 'keychain-db', '1pif', '1pux', 'opvault', 'agilekeychain', 'psafe3',
  'crt', 'cer', 'der', 'gpg', 'ovpn', 'mobileprovision', 'htpasswd', 'tfvars', 'tfstate',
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
/** Files of programs that hold the passwords of a server or a whole database, whatever stands around them. */
const FILES = new Set(['wp-config.php', 'settings.py', 'dump.sql']);
/** What password managers call the files they export. */
const EXPORTS = /^(bitwarden|1password|lastpass|keepass(xc)?|dashlane|nordpass|enpass|roboform|proton ?pass)\b.*\.(csv|json|xml|txt|zip|html?)$/;

/** Whether the name or type of a file says that it may hold passwords or keys. */
export function secretName(path: string) {
  const name = path.slice(path.lastIndexOf('/') + 1).normalize('NFC');
  if (tells(name)) return true;
  if (!technical(name)) return false;
  // A program puts its own ends behind the name of the file it works on, as in "server.pem.tmp" and ".settings.py.17.swp".
  for (let rest = name.replace(/^\.+/, ''), at = rest.lastIndexOf('.'); at > 0; at = rest.lastIndexOf('.')) {
    rest = rest.slice(0, at);
    if (tells(rest)) return true;
  }
  return false;
}

function tells(given: string) {
  // Programmers join words with capitals, as in "dbPassword.py" and "AWSCredentials.ts".
  const apart = given.replace(/(?<=\p{Ll})(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/gu, '_');
  return holds(given.toLowerCase()) || (apart !== given && holds(apart.toLowerCase()));
}

function holds(name: string) {
  const dot = name.lastIndexOf('.');
  if (TYPES.has(name.slice(dot + 1)) && dot >= 0) return true;
  if (FILES.has(name)) return true;
  // Settings of a program, such as "prod.env.ts".
  if (name.includes('.env.')) return true;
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
const key = (path: string) => createHash('sha256').update(path).digest('hex').slice(0, 32);
const ENTRY = /^(-?)([0-9a-f]{32})(?:@([0-9a-f]{32}))?$/;
/** `mark`: which file it was said about. `loose`: a yes of an older build, which did not note that. `no`: taken back. */
interface Said { mark?: string; loose?: boolean; no?: boolean }

/**
 * The files of a source that the person let Lumen read in spite of their name. Kept as hashes, so no name stays here when a
 * file goes: `path@mark` for a yes, `-path` beside it once it was taken back, and `path` alone from a build that did not
 * know marks. Such a build does not find the first kind, so there the file stays closed. What cannot be read counts as no yes.
 */
export class Allowed {
  private said = new Map<string, Said>();
  constructor(private readonly store: Store, private readonly id: string) {
    let saved: unknown;
    try { saved = JSON.parse(store.getSetting(setting(id)) ?? '[]'); } catch { /* Damaged, so nothing was said. */ }
    for (const text of Array.isArray(saved) ? saved : []) {
      const [, no, path, mark] = (typeof text === 'string' && ENTRY.exec(text)) || [];
      if (!path || (no && mark)) continue;
      this.said.set(path, { ...this.said.get(path), ...(no ? { no: true } : mark ? { mark } : { loose: true }) });
    }
  }

  has(path: string) { const said = this.said.get(key(path)); return Boolean(said && !said.no && (said.mark || said.loose)); }
  /** Whether the person let it in once and took that back. */
  once(path: string) { return Boolean(this.said.get(key(path))?.no); }
  /** Whether the person said anything about it. It may have an everyday name by now. */
  about(path: string) { return this.said.has(key(path)); }
  /** Whether Lumen leaves this file closed. */
  held(path: string) { return this.once(path) || (secretName(path) && !this.has(path)); }

  /** The yes is for the file with this mark, and for no other that has its name later. */
  allow(path: string, mark: string) { this.said.set(key(path), { mark }); this.save(); }
  takeBack(path: string) {
    const said = this.said.get(key(path));
    if (said) this.said.set(key(path), { mark: said.mark, no: true });
    this.save();
  }
  /** Another file has its name, so the yes is over. */
  end(path: string) { if (this.has(path)) this.said.delete(key(path)); this.save(); }

  /** A yes of an older build is for the file that is found first. */
  bind(file: FoundFile) { if (this.said.get(key(file.path))?.loose && this.has(file.path)) this.allow(file.path, file.mark?.() ?? ''); }

  /** The file as it may be opened, which checks once more that it is the one that was let in. Null when it stays closed. */
  opened(file: FoundFile): FoundFile | null {
    const said = this.said.get(key(file.path));
    if (this.held(file.path) || said?.loose) return null;
    return !said ? file : said.mark === file.mark?.() ? { ...file, read: () => file.read(said.mark) } : null;
  }

  /**
   * After a look: what was said goes along with its file, also to another name, where the number of the file tells for
   * certain. A yes whose file is gone or was replaced is over. `stays`: files that could not be seen this time.
   */
  follow(files: readonly FoundFile[], stays: Iterable<string>) {
    if (!this.said.size) return;
    const at = new Map(files.map((file) => [key(file.path), file]));
    const unseen = new Set([...stays].map(key));
    const next = new Map<string, Said>();
    const lost: [string, Said][] = [];
    for (const [path, said] of this.said) {
      const file = at.get(path);
      if (file && said.loose && !said.no) next.set(path, { mark: file.mark?.() });
      else if (file ? said.mark === file.mark?.() : unseen.has(path)) next.set(path, said);
      else lost.push([path, said]);
    }
    const known = lost.some(([, { mark }]) => mark) ? Map.groupBy(files.filter(({ sure }) => sure), (file) => file.mark!()) : undefined;
    for (const [path, said] of lost) {
      const [to, ...others] = known?.get(said.mark ?? '') ?? [];
      const now = to && !others.length ? key(to.path) : said.no ? path : null;
      if (now) next.set(now, { ...next.get(now), mark: said.mark, ...((said.no || next.get(now)?.no) && { no: true }) });
    }
    this.said = next;
    this.save();
  }

  private save() {
    const text = JSON.stringify([...this.said].flatMap(([path, { mark, loose, no }]) => [...(no ? [`-${path}`] : loose ? [path] : []), ...(mark && !(loose && !no) ? [`${path}@${mark}`] : [])]));
    if (text !== (this.store.getSetting(setting(this.id)) ?? '[]')) this.store.setSetting(setting(this.id), text === '[]' ? null : text);
  }
}
export const forgetAllowed = (store: Store, id: string) => store.setSetting(setting(id), null);

/**
 * Lists a file by name and leaves it closed. One that was read before keeps its record, and is not called gone.
 * True when it is new here.
 */
export function keepClosed(db: Database, id: string, file: FoundFile, row: FileRow | undefined, now: number) {
  if (row && row.state !== 'missing' && (row.state === 'done' || row.reason === SECRET || row.reason === 'mind_deleted')) return false;
  const back = row?.state === 'missing' && (row.record_id || row.reason === 'mind_deleted');
  const [state, reason] = !back ? ['skipped', SECRET] : row.reason === 'mind_deleted' ? ['skipped', row.reason] : ['done', row.reason];
  db.query(`INSERT OR REPLACE INTO mind_files (source_id, path, size, mtime, text_hash, record_id, state, reason, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, file.path, file.size, file.mtime, row?.text_hash ?? null, row?.record_id ?? null, state!, reason!, now);
  return !row;
}
