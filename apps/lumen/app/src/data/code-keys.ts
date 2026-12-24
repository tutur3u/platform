/**
 * Tells whether a file with code holds a key or a password. It looks for the shapes that services give their keys, and for
 * values beside a name that says what they are. It cannot find every one, such as a password in a sentence, and a harmless
 * value can look like one: then the file is left out all the same.
 *
 * The text comes from anybody, so no pattern here can go back over more than a few hundred letters.
 */
const SHAPES = [
  /-----BEGIN (?:[A-Z0-9]{1,12} ){0,4}PRIVATE KEY/, /\bPuTTY-User-Key-File-\d/, /\bAGE-SECRET-KEY-1[A-Z0-9]{20}/,
  /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/, /\bAccountKey=[A-Za-z0-9+/=]{40}/,
  /\bgh[pousr]_[A-Za-z0-9]{30}/, /\bgithub_pat_[A-Za-z0-9_]{30}/, /\bglpat-[\w-]{20}/, /\bATATT3x[\w-]{20}/,
  /\b[sr]k_(?:live|test)_[A-Za-z0-9]{10}/, /\bwhsec_[A-Za-z0-9+/]{20}/, /\bsq0(?:atp|csp)-[\w-]{20}/, /\bshp(?:at|ca|pa|ss)_[a-fA-F0-9]{30}/,
  /\bAIza[\w-]{30}/, /\bya29\.[\w-]{20}/, /\bGOCSPX-[\w-]{20}/,
  /\bxox[abeoprs]-[\w-]{10}/, /\bhooks\.slack\.\w{2,3}\/services\/T\w{5,20}\/B\w{5,20}\/\w{10}/, /\bdiscord(?:app)?\.\w{2,3}\/api\/webhooks\/\d{10,25}\/[\w-]{20}/, /\b\d{8,10}:AA[\w-]{30}/,
  /\bnpm_[A-Za-z0-9]{30}/, /\bpypi-[\w-]{40}/, /\bhf_[A-Za-z0-9]{30}/, /\bdo[opr]_v1_[a-f0-9]{40}/, /\bsb(?:p_[a-f0-9]{30}|_secret_[\w-]{20})/,
  /\bSG\.[\w-]{16,40}\.[\w-]{16}/, /\bSK[0-9a-f]{32}\b/, /\b(?:lin_api|ntn|ttr|dop|glsa|dckr_pat)_[A-Za-z0-9_-]{20}/,
  // A private key once more in base64, as files for Kubernetes hold it. A certificate begins alike and is none.
  /LS0tLS1CRUdJTi[A-Za-z0-9+/]{0,40}?(?:UFJJVkFURSBLRV|BQUklWQVRFIEtFW|BSSVZBVEUgS0VZ)/, /\bclient-?key-?data["']?\s{0,5}:\s{0,5}["']?[A-Za-z0-9+/]{40}/i,
  /\beyJ[\w-]{10,400}\.eyJ[\w-]{10,2000}\.[\w-]{10}/,
];
/** `sk-` also begins the names of many styles. A key has numbers in it. */
const LONG_KEY = /\bsk-(?=[\w-]{0,60}\d)[\w-]{20}/;

/** A value that stands for one that is put in later. */
const LATER = /^(?:%|<|\{|x{3}|\*{2}|\.{3})|^\$[{(A-Za-z_]|\$\{|\{\{|#\{|^your[-_]/i;
/** Values that say what kind of thing something is, as in `password: 'string'`. */
const KINDS = new Set(['string', 'text', 'hidden', 'required', 'optional', 'none', 'null', 'undefined', 'true', 'false', 'unknown', 'number', 'bytes', 'bearer', 'basic', 'empty', 'varchar', 'char']);
/** A name in letters only that speaks of a password, as in `name="current-password"`, is no password. */
const SPOKEN = /passw|pwd|pass$|secret|token|key|credential|auth/;

const NAMES = /(passw(?:or)?d|passphrase|pwd|mat[_-]?khau|(?:db|sql|pg|user|root|admin|smtp|mail|ftp|ssh|my)[_-]?pass(?![a-z]))|(secret|credential)|(pass)(?![a-z])|token|(?:api|access|private|encryption|signing|auth|master|account)[_-]?key/gi;
/** `pass` is a word of its own in `DB_PASS`, `dbPass` and `pass`, and none in `compass` or `bypass`. */
const ownWord = (text: string, at: number) => !/[a-z]/i.test(text[at - 1] ?? '') || /[a-z]P/.test(text.slice(at - 1, at + 1));
/** Beside the name of a user it is a password. Alone it may as well be a test that went well or a step of a drawing. */
const besideUser = (text: string, at: number) => /user|login/i.test(text.slice(Math.max(0, at - 120), at));
/** What may still belong to the name, as in `SECRET_KEY`, `passwords` or `password_prod2`. */
const SAME = /^(?:s|[_-]?key|[_-]?value|[_-]?prod(?:uction)?|[_-]?dev|[_-]?test|[_-]?default|[_-]?\d{1,4})*$/i;
const REST = String.raw`([\w$-]{0,40})["'\x60\[\]]{0,3}\s{0,20}`;
/** After the name: a type perhaps, what gives it a value, a brace as in the attributes of a page, and the value in quotes. */
const QUOTED = new RegExp(String.raw`${REST}(?:(?:\??:\s{0,9}&?(?:'\w{1,12} )?|(?=string\b))[A-Za-z][\w.<>|\[\]? ]{0,40}(?:!\s{1,3})?(?==))?(=>|:=|={1,3}|\?\?=?|\|\|=?|:|,|\()\s{0,20}(\{\s{0,9})?(?:[A-Za-z@]{1,2})?(["'\x60])`, 'y');
/** The same in the languages of a command line, where a value needs no quotes. */
const BARE = /([\w-]{0,40})\s{0,5}[:?+]?=\s{0,5}([^\s"'`;&|<>(){}$]{4,300})/y;
/** Some commands take a name and its value with only a space between them, as in `ENV NAME value`. */
const SPACED = /^([ \t]{0,20}[%!]?(?:(?:set_)?env|setenv|setx|set -\w{1,4})[ \t]{1,9}[\w-]{1,80})[ \t]{1,9}(?=[^\s=])/gim;
const COMMANDS = new Set(['Shell', 'Batch', 'PowerShell', 'Dockerfile', 'Make', 'Just']);

/** Languages that say little about what stands in a file: a script writes settings too, and '' is any text. In a Makefile a name with a colon is a task. */
const LOOSE = new Set(['Shell', 'Batch', 'PowerShell', 'Dockerfile', '']);

type Sort = 'password' | 'secret' | 'key';
/** `strict`: it may as well be about a password as be one, so it has to look like one. */
function telling(value: string, sort: Sort, strict: boolean) {
  if (value.length < 4 || value.length > 300 || /\s/.test(value) || LATER.test(value)) return false;
  const letters = value.toLowerCase().replace(/[^\p{L}]/gu, '');
  const digits = value.replace(/\D/g, '').length;
  if (KINDS.has(letters) || (!digits && SPOKEN.test(letters))) return false;
  if (sort === 'key') return value.length >= 16 && digits > 1 && letters.length > 0 && !/^(?:\.{0,2}\/|\w{2,10}:\/\/)/.test(value);
  if (value.length < (sort === 'secret' ? 8 : 4)) return false;
  // One word with a capital is a label, as in `password: 'Kennwort'`.
  return strict ? (digits > 0 || /[^\w\-./:#]/.test(value)) && !/^(?:[./#]|\w{2,10}:\/\/)/.test(value) : !/^\p{Lu}\p{Ll}+$/u.test(value);
}

/** The text up to the same quote on the same line, or null when there is none nearby. Three quotes together open a text like one does. */
function quoted(text: string, start: number, quote: string, brace: boolean) {
  const from = text.startsWith(quote + quote, start) ? start + 2 : start;
  for (let at = from; at < text.length && at <= from + 300; at += 1) {
    if (text[at] === '\\') at += 1;
    // A brace that holds more than this one value begins a list of names.
    else if (text[at] === quote) return brace && !/^["'`]{1,3}\s{0,9}\}/.test(text.slice(at, at + 13)) ? null : text.slice(from, at);
    else if (text[at] === '\n') return null;
  }
  return null;
}

/** In YAML: the start of a line up to the name, perhaps in a list, as a comment, or as the name of a variable whose value follows. */
const LINE = /^[ \t]{0,80}(?:#[ \t]{0,9})?(?:-[ \t]{1,9}){0,3}(?:["']?name["']?:[ \t]{1,9})?["']?([\w.-]{0,80})$/;
/** And the rest: one value without spaces up to the end of the line, on the next one after `|` or `>`, or beside `value`. */
const PLAIN = /([\w-]{0,40})["']?(?:[ \t]{0,9}:[ \t]{1,9}(?:[|>][+-]?[ \t]{0,9}\n[ \t]{1,80})?|[ \t]{0,9}\n[ \t]{1,80}["']?value["']?:[ \t]{1,9}["']?)([^\s"'`{}[\](),;|>&*#]\S{3,299})(?:[ \t]{1,20}#|[ \t]{0,20}(?:\n|$))/y;
/** What says how things stand with a password, or when one is needed. */
const STATES = new Set(['always', 'changed', 'default', 'disabled', 'enabled', 'expired', 'forgotten', 'generated', 'given', 'incorrect', 'inherit', 'invalid', 'isrequired', 'missing', 'never', 'on_create', 'prompt', 'readonly', 'redacted', 'reset', 'unchanged', 'writeonly', 'wrong', 'yours']);
/** A place, the number of a version, a part of something else, a call or a type with another one in it. */
const ELSEWHERE = /^(?:~|\.{0,2})\/|^\w{2,10}:\/\/|^[~^v]?\d{1,5}\.\d{1,5}\.\d|^[a-z_$][\w$]*(?:\.[\w$]+){0,9}(?:\([^\s]*\)|\[[^\s]*\])$|^(?:self|this|user|form|input|config|settings|env|var|local|data|values|params|args|secrets|process)\.[\w$.]+$/i;
/** Words joined by signs are the name of a secret that is kept elsewhere, as in `secret: harbour-db-2`. */
const isName = (value: string) => /^[a-z\d._:/-]+$/.test(value) && value.split(/[._:/-]/).some((part, _, all) => all.length > 1 && /^[a-z]{3,}$/.test(part) && /[g-z]/.test(part));

function plain(text: string, start: number, end: number, sort: Sort) {
  PLAIN.lastIndex = end;
  const found = PLAIN.exec(text);
  // More than one password is a number of them, and a key of one is the name it is kept under.
  if (!found || !SAME.test(found[1]!) || /s$/i.test(found[1]!) || (sort === 'password' && /key$/i.test(found[1]!))) return false;
  const from = Math.max(0, start - 200);
  const before = text.slice(from, start), line = before.lastIndexOf('\n');
  const lead = line < 0 && from ? null : LINE.exec(before.slice(line + 1));
  const value = found[2]!.replace(/["']$/, '');
  if (!lead || /[,;{(]$/.test(value) || ELSEWHERE.test(value) || STATES.has(value.toLowerCase())) return false;
  if (sort !== 'password') return telling(value, sort, true) && !isName(value);
  // A word with letters beyond a to z belongs to a sentence, and so may any word in a comment or after `Password:`.
  return !(/^\p{L}+$/u.test(value) && /[^a-z]/i.test(value)) && telling(value, sort, /^\s*#/.test(lead[0]) || (!lead[1] && /^[A-Z][a-z]/.test(text.slice(start, start + 2))));
}

/** A Secret for Kubernetes says what it is, so each of its values counts, whatever its name is. */
const SECRET = /^[ \t]{0,40}(?:-[ \t]{1,9})?["']?kind["']?:[ \t]{0,9}["']?Secret["']?,?[ \t]{0,9}(?:[ \t]#|$)/m;
const SECRET_DATA = /^[ \t]{0,40}(?:-[ \t]{1,9})?["']?(?:data|stringData)["']?:[ \t]{0,9}\{?[ \t]{0,9}(?:[ \t]#|$)/;
const ENTRY = /^[ \t]{1,80}["']?[\w.-]{1,253}["']?:[ \t]{0,9}["']?([^\s"'#]{0,300})/;
function secretFile(text: string) {
  if (!SECRET.test(text)) return false;
  for (const part of text.split(/^---[ \t]*$/m)) {
    if (!SECRET.test(part)) continue;
    // How far the line with `data:` stands to the right. What stands further is its values, down to the next line that does not.
    let edge = -1;
    for (const line of part.split('\n')) {
      const at = line.search(/\S/);
      if (at < 0 || line[at] === '#') continue;
      if (SECRET_DATA.test(line)) edge = at;
      else if (at <= edge) edge = -1;
      else if (edge >= 0 && telling(ENTRY.exec(line)?.[1] ?? line.slice(at, at + 301).split(/\s/, 1)[0]!, 'password', false)) return true;
    }
  }
  return false;
}

function named(text: string, language: string) {
  for (const hit of text.matchAll(NAMES)) {
    if (hit[3] && !ownWord(text, hit.index)) continue;
    const sort: Sort = hit[1] || hit[3] ? 'password' : hit[2] ? 'secret' : 'key';
    const unsure = Boolean(hit[3]) && !besideUser(text, hit.index);
    const end = hit.index + hit[0].length;
    QUOTED.lastIndex = end;
    const found = QUOTED.exec(text);
    if (found) {
      const value = quoted(text, QUOTED.lastIndex, found[4]!, Boolean(found[3]));
      const apart = found[2] === ',' || found[2] === '(';
      // What follows `pass` in a list is another outcome, and a letter written as its number is the sign for one.
      const outcome = unsure && (apart || value?.startsWith('\\'));
      if (value !== null && !outcome && telling(value, sort, unsure || apart || !SAME.test(found[1]!))) return true;
    }
    if (!unsure && LOOSE.has(language) && plain(text, hit.index, end, sort)) return true;
    if (!COMMANDS.has(language)) continue;
    BARE.lastIndex = end;
    const bare = BARE.exec(text);
    if (bare && telling(bare[2]!, sort, unsure || !SAME.test(bare[1]!))) return true;
  }
  return false;
}

/** What follows in a .netrc: the end of the line or text, or the next word it knows. */
const NEXT = String.raw`(?=["'\x60\\]|[ \t]{0,9}$|\s{1,9}(?:login|account|port|machine|default|macdef|#))`;
const netrc = (who: string) => new RegExp(String.raw`(?:^|["'\x60])[ \t]{0,9}${who}(?:\s{1,9}(?:login|account|port)\s{1,9}\S{1,200}){0,3}\s{1,9}password\s{1,9}["']?([^\s"'\x60\\]{4,200})${NEXT}`, 'gm');
/** A line of a .pgpass: computer:port:database:user:password. A line of a log has a level or a method there, and an address only short parts. */
const pgpass = (start: string, port: string, end: string) => new RegExp(String.raw`${start}(?!(?:[\da-f]{1,4}:){4}[\da-f]{1,4}(?:["'\x60\s]|$))[\w.*-]{1,200}:${port}:(?!(?:\d{1,9}|TRACE|DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|CRITICAL|FATAL|GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS):)[^\s:"'\x60]{1,100}:[^\s:"'\x60]{1,100}:((?:\\.|[^\s:\\"'\x60]){4,200})${end}`, 'gm');

/** Values whose place says what they are, whatever stands before them. */
const PLACES: { shape: RegExp; sort: Sort; strict?: boolean; languages?: ReadonlySet<string> }[] = [
  // An address with a name and a password in front.
  { shape: /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/?#@"'<>`]{0,100}:([^\s/@"'<>`]{1,200})@/gi, sort: 'password' },
  // In a row of settings, as in "Server=harbour;Password=...;".
  { shape: /[;"'`]\s{0,3}(?:password|pwd)\s{0,3}=\s{0,3}([^\s;"'`]{4,200})[;"'`]/gi, sort: 'password', strict: true },
  { shape: /\b(?:Bearer|Basic)\s{1,3}([A-Za-z0-9+/=._~-]{16,300})/g, sort: 'key' },
  { shape: /\b(?:identified\s{1,5}by|password)\s{1,5}(?:as\s{1,5})?'([^'\n]{4,200})'/gi, sort: 'password', languages: new Set(['SQL']) },
  { shape: /\s(?:-u|--user)[ =]{1,3}["']?[^\s:"'$]{1,100}:([^\s"'$]{4,200})/g, sort: 'password', languages: COMMANDS },
  { shape: /--?(?:password|passwd|pass|token|secret)[ =]{1,3}["']?([^\s"'$<{-][^\s"'$<{]{3,200})/gi, sort: 'password', strict: true, languages: COMMANDS },
  // The name of a computer has a dot or a number. Other words can begin a sentence.
  { shape: netrc(String.raw`machine\s{1,9}(?:localhost|(?=[a-zA-Z_-]{0,100}[.\d:])\S{1,200})`), sort: 'password' },
  { shape: netrc(String.raw`(?:machine\s{1,9}\S{1,200}|default)`), sort: 'password', strict: true },
  // The usual ports of PostgreSQL, or any. With another number it has to be a whole line or a whole text in quotes.
  { shape: pgpass(String.raw`(?<![\w.:*/@-])`, String.raw`(?:54\d\d|6432|\*)`, String.raw`(?=["'\x60\s]|$)`), sort: 'password' },
  { shape: pgpass(String.raw`(?:^[ \t]{0,9}|(?<=["'\x60]))`, String.raw`\d{3,5}`, String.raw`(?=["'\x60\\]|[ \t]{0,9}$)`), sort: 'password', strict: true },
];

/** The reason of a file with code in which a key or password was found. */
export const CODE_KEY = 'data_code_key';

/** `language` as `languageOf` names it, or '' for a notebook. */
export function holdsKey(text: string, language: string) {
  if (SHAPES.some((shape) => shape.test(text)) || LONG_KEY.test(text)) return true;
  for (const { shape, sort, strict = false, languages } of PLACES) {
    if (languages && !languages.has(language)) continue;
    for (const [, value] of text.matchAll(shape)) if (telling(value!, sort, strict)) return true;
  }
  if (secretFile(text)) return true;
  return named(COMMANDS.has(language) ? text.replace(SPACED, '$1=') : text, language);
}

/** The same for a text of any length in no known language, so it is searched as strictly as a list of commands too. */
export const holdsAnyKey = (text: string) => ['', 'Shell', 'SQL'].some((language) => {
  const search = keySearch(language);
  return search.add(text) || search.end();
});

/** How much is searched at once, and how much of it is searched again with what follows: more than the longest shape. */
export const PIECE = 256 * 1024;
const AGAIN = 4_000;
/** The end of a text, from the start of a line or word, so that a word cut in two does not look like another one. */
function endOf(text: string) {
  const from = text.length - AGAIN;
  if (from <= 0) return text;
  const line = text.lastIndexOf('\n', from);
  if (line >= 0 && from - line < 1_000) return text.slice(line + 1);
  let at = from;
  while (at > 0 && from - at < 1_000 && /[\w-]/.test(text[at]!)) at -= 1;
  return text.slice(at);
}

/** Searches a text of any length that comes in pieces, and holds only little of it. Both functions tell whether something was found. */
export function keySearch(language: string) {
  let kept = '', next = '', found = false;
  const search = (last = false) => {
    const text = kept + next;
    next = '';
    // A line that goes on in the next piece is searched with it, since half a value can look like a whole one.
    const line = text.lastIndexOf('\n') + 1;
    const whole = last || text.length - line > AGAIN ? text : text.slice(0, line);
    found ||= holdsKey(whole.replaceAll('\r\n', '\n'), language);
    kept = endOf(whole) + text.slice(whole.length);
  };
  return {
    add(text: string) {
      for (let at = 0; at < text.length && !found; at += PIECE) {
        next += text.slice(at, at + PIECE);
        if (next.length >= PIECE) search();
      }
      return found;
    },
    end() {
      if (!found) search(true);
      return found;
    },
  };
}
