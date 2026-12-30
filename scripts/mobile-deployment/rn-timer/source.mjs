// Reads the text of a harmless file and lists why it may not ship without an
// approval. Two nets: which files it may load, and which words it may hold.
//
// Both read the raw text, comments and strings included. An unusual spelling
// stops the timer; it never passes as unknown.
import { APP } from './facts.mjs';
import { harmlessKind, isTestFile } from './paths.mjs';

const PACKAGES = new Set([
  'react',
  'react-native',
  '@expo/vector-icons',
  'react-native-safe-area-context',
  'expo-status-bar',
]);
/** Tests beside a screen render it with this. The app never loads them. */
const TEST_PACKAGES = new Set(['@testing-library/react-native']);

const NAMES = String.raw`[\w$\s{},*]+?`;
const IMPORT = new RegExp(
  String.raw`^import\s+(?:(?:type\s+)?(${NAMES})\s+from\s+)?(['"])([^'"\\\n]+)\2`,
  'u'
);
const EXPORT_FROM = new RegExp(
  String.raw`^export\s+(?:type\s+)?([\w$\s{},*]+?)\s+from\s+(['"])([^'"\\\n]+)\2`,
  'u'
);
const EXPORT_LIST = /^export\s+(?:type\s+)?\{[\w$\s,]*\}\s*;/u;

/**
 * Text after `import` that no import statement can have: a key, a phrase such
 * as "import the file" or "import {count} users", or the end of a string.
 */
const PROSE = [
  /^import\s*[:,;)?!-]/u,
  /^import\s+(?!(?:type|typeof|defer|source|module)\b)\w+(?:\.|\s+(?!from\b)[\w(`])/u,
  /^import\s+\{\w+\}\s+(?!from\b)[a-z]/u,
  /^import(['"])(?![^\n]*(?:\1|\\))/u,
];

/** Every file name a source text loads, or the reasons it cannot be read. */
export function readImports(text) {
  const imports = [];
  const problems = [];
  const plain = decode(text);
  // A name may be spelled with escapes, so `r\u0065quire` is a call as well.
  if (plain !== text && readImports(plain).problems.length)
    problems.push('a hidden import');
  // After a dot or a dash the word is part of a name, unless a call follows.
  for (const { index } of text.matchAll(
    /(?<![\w$])(?:(?<![.-])import(?![\w$])|import(?=\s*(?:[(/]|\.\s*(?:defer|source)\b)))/gu
  )) {
    const rest = text.slice(index);
    if (PROSE.some((pattern) => pattern.test(rest))) continue;
    const match = IMPORT.exec(rest);
    if (match) imports.push({ names: match[1] ?? '', from: match[3] });
    else problems.push('an import that is not a plain statement');
  }
  for (const { index } of text.matchAll(/(?<![\w$.-])export(?![\w$])/gu)) {
    const rest = text.slice(index);
    if (!/^export\s*(?:type\s*)?(?:[{*]|\/[/*])/u.test(rest)) continue;
    if (EXPORT_LIST.test(rest)) continue;
    const match = EXPORT_FROM.exec(rest);
    if (match) imports.push({ names: match[1], from: match[3] });
    else problems.push('an export that is not a plain statement');
  }
  // "require" and a word on the same line are a sentence; the rest can be a call.
  if (
    /(?<![\w$])require(?![\w$])(?![ \t]+(?!as\b|satisfies\b)[a-zA-Z])/u.test(
      text
    )
  )
    problems.push('require()');
  return { imports, problems };
}

function resolveBeside(path, name) {
  const parts = path.split('/').slice(0, -1);
  for (const part of name.split('/')) {
    if (part === '.' || part === '') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

/** All files Metro could choose for a relative name, on any platform. */
function targetsOf(path, name, files) {
  const base = resolveBeside(path, name);
  const ending = /^(?:\/index)?(?:\.(?:ios|android|native|web))?\.[a-z]+$|^$/u;
  const folder = base.slice(0, base.lastIndexOf('/') + 1);
  return files
    .within(folder)
    .filter(
      (file) => file.startsWith(base) && ending.test(file.slice(base.length))
    );
}

/** Whether a file reaches the device or the network by itself. */
function isConnected(text) {
  const { imports, problems } = readImports(text);
  return (
    problems.length > 0 ||
    imports.some(({ from }) => !from.startsWith('.') && !PACKAGES.has(from))
  );
}

/**
 * Why the imports of a file need an approval. `files.within(folder)` lists the
 * tracked files under a folder and `files.read(path)` returns their text.
 */
export function importReasons(path, text, files) {
  const { imports, problems } = readImports(text);
  const reasons = [...problems];
  const test = isTestFile(path);
  for (const { names, from } of imports) {
    if (!from.startsWith('.')) {
      if (!PACKAGES.has(from) && !(test && TEST_PACKAGES.has(from)))
        reasons.push(`it imports ${from}`);
      else if (from === 'react-native' && !/^\{[^*]*\}$/u.test(names.trim()))
        reasons.push('it takes react-native as a whole');
      continue;
    }
    if (!resolveBeside(path, from).startsWith(APP)) {
      reasons.push(`it imports ${from} from outside the app`);
      continue;
    }
    const targets = targetsOf(path, from, files);
    if (!targets.length) reasons.push(`${from} is not in the commit`);
    for (const target of targets) {
      const kind = harmlessKind(target);
      if (kind !== 'code' && kind !== 'image')
        reasons.push(`it imports ${target}`);
      else if (!test && isTestFile(target))
        reasons.push(`it imports the test file ${target}`);
      else if (
        kind === 'code' &&
        !isTestFile(target) &&
        isConnected(files.read(target))
      )
        reasons.push(`it imports ${target}, which is connected`);
    }
  }
  return [...new Set(reasons)];
}

/** Words of accounts, storage, requests and device access. */
const WORDS = [
  ['sign-in', /sign[-_ ]?in(?![a-z])|\blog[-_ ]?in(?![a-z])/iu],
  ['authentication', /(?<![a-z])auth(?!ors?(?![a-z])|ored|oring)|OAuth/iu],
  ['a sign-in secret', /password|passkey|credential/iu],
  ['a sign-in token', /(?:access|refresh|bearer|id|csrf)[-_ ]?token/iu],
  ['session', /session/iu],
  ['secure storage', /secure[-_ ]?stor|keychain|AsyncStorage|FileSystem/iu],
  ['the request layer', /supabase|internal-api|account-api|data\/request/iu],
  [
    'a direct network call',
    /\bfetch\b|XMLHttpRequest|WebSocket|EventSource|sendBeacon|axios/u,
  ],
  ['a web view', /web[-_ ]?view/iu],
  ['Linking', /\bLinking\b|openURL/u],
  [
    'native modules',
    /Native_?Modules?|TurboModule|requireNative|codegenNative/u,
  ],
  ['native events', /NativeEventEmitter|DeviceEventEmitter/u],
  ['Settings', /\bSettings\b/u],
  ['Share', /\bShare\b/u],
  ['PermissionsAndroid', /PermissionsAndroid/u],
  ['uri', /\buri\b/u],
  [
    'hidden access',
    /\beval\b|\bFunction\s*\(|\bglobalThis\b|(?<![\w-])global(?=\s*(?:[.[?;,)=}]|as\b))|\bwindow\s*[.[]|\b__[rd]\b|_\$\$_|\bconstructor\s*[.[(]/u,
  ],
];

const decode = (text) =>
  text.replace(
    /\\(?:u\{([0-9a-f]{1,6})\}|u([0-9a-f]{4})|x([0-9a-f]{2}))/giu,
    (whole, long, short, byte) => {
      const code = Number.parseInt(long ?? short ?? byte, 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
  );

export function wordReasons(text) {
  const plain = decode(text);
  return WORDS.filter(
    ([, pattern]) => pattern.test(text) || pattern.test(plain)
  ).map(([name]) => `its text names ${name}`);
}

const starts = (bytes, ...values) =>
  values.every((value, index) => bytes[index] === value);

/** Whether the bytes are the picture the name says. */
export function isImage(path, bytes) {
  const type = path.slice(path.lastIndexOf('.') + 1);
  if (type === 'png')
    return starts(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  if (type === 'jpg' || type === 'jpeg') return starts(bytes, 0xff, 0xd8, 0xff);
  if (type === 'gif') return starts(bytes, 0x47, 0x49, 0x46, 0x38);
  return (
    starts(bytes, 0x52, 0x49, 0x46, 0x46) &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP'
  );
}
