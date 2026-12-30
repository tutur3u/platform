// Reads the text of a harmless file and lists why it may not ship without an
// approval. Two nets: which files it may load, and which words it may hold.
//
// Both read the raw text, comments and strings included, and stop on the unusual
// spellings they know. This finds changes that nobody noticed. It does not hold
// against somebody who hides an address on purpose, for example in pieces.
import { APP } from './facts.mjs';
import {
  harmlessKind,
  isSharedLogic,
  isTestFile,
  outsideKind,
} from './paths.mjs';

/**
 * What a harmless file may take from each package. Every other name stops, so
 * a part of React Native that loads an address, opens another app or shares
 * something needs an approval. `Image` is left out for that reason. `null`
 * allows the whole package.
 */
const PACKAGES = new Map([
  ['react', null],
  [
    'react-native',
    new Set([
      'AccessibilityInfo',
      'ActivityIndicator',
      'Animated',
      'AppState',
      'BackHandler',
      'FlatList',
      'Keyboard',
      'KeyboardAvoidingView',
      'Modal',
      'PanResponder',
      'PixelRatio',
      'Platform',
      'Pressable',
      'RefreshControl',
      'ScrollView',
      'SectionList',
      'StyleSheet',
      'Switch',
      'Text',
      'TextInput',
      'View',
      'VirtualizedList',
      'useColorScheme',
      'useWindowDimensions',
    ]),
  ],
  ['@expo/vector-icons', new Set(['Ionicons'])],
  [
    'react-native-safe-area-context',
    new Set(['SafeAreaProvider', 'SafeAreaView', 'useSafeAreaInsets']),
  ],
  ['expo-status-bar', new Set(['StatusBar'])],
]);
/** `Animated` also holds an image and can wrap any part, so its use is listed. */
const ANIMATED =
  /\bAnimated\b(?!\.(?:View|Text|ScrollView|Value|timing|spring|loop|sequence|parallel|delay|CompositeAnimation|AnimatedInterpolation|WithAnimatedValue)\b)/u;
const NATIVE_IMPORT = /\bimport\s+\{[^{}]*\}\s+from\s+'react-native'/gu;
/** Tests beside a screen render it with this. The app never loads them. */
const TEST_PACKAGES = new Set(['@testing-library/react-native']);

const NAMES = String.raw`[\w$\s{},*]+?`;
const IMPORT = new RegExp(
  String.raw`^import\s+(?:(type\s+)?(${NAMES})\s+from\s+)?(['"])([^'"\\\n]+)\3`,
  'u'
);
const EXPORT_FROM = new RegExp(
  String.raw`^export\s+(type\s+)?([\w$\s{},*]+?)\s+from\s+(['"])([^'"\\\n]+)\3`,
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

const readMatch = ([, type, names = '', , from]) => ({
  type: Boolean(type),
  names: names.trim(),
  from,
});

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
    if (match) imports.push(readMatch(match));
    else problems.push('an import that is not a plain statement');
  }
  for (const { index } of text.matchAll(/(?<![\w$.-])export(?![\w$])/gu)) {
    const rest = text.slice(index);
    if (!/^export\s*(?:type\s*)?(?:[{*]|\/[/*])/u.test(rest)) continue;
    if (EXPORT_LIST.test(rest)) continue;
    const match = EXPORT_FROM.exec(rest);
    if (match) imports.push(readMatch(match));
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

/** Why an import from a package needs an approval, or null. */
function packageReason({ type, names, from }, test, extra) {
  if (test && TEST_PACKAGES.has(from)) return null;
  if (!PACKAGES.has(from)) return `it imports ${from}`;
  const allowed = PACKAGES.get(from);
  // The compiler removes types, so the app never loads them.
  if (!allowed || type) return null;
  const list = /^\{([^{}*]*)\}$/u.exec(names)?.[1];
  if (list === undefined) return `it takes ${from} as a whole`;
  for (const entry of list.split(',').map((part) => part.trim())) {
    if (!entry || /^type\s+[\w$]+(?:\s+as\s+[\w$]+)?$/u.test(entry)) continue;
    const name = /^([\w$]+)(?:\s+as\s+[\w$]+)?$/u.exec(entry)?.[1];
    if (name === 'Animated' && entry !== name) return 'it renames Animated';
    if (!allowed.has(name) && name !== extra)
      return `it takes ${name ?? entry} from ${from}`;
  }
  return null;
}

/**
 * What a file loads by itself: `reasons` against it and the files of the app
 * that it can load.
 */
function readFile(path, text, files, { loaded = false } = {}) {
  const { imports, problems } = readImports(text);
  const test = isTestFile(path);
  const reasons = [...problems];
  if (ANIMATED.test(text.replace(NATIVE_IMPORT, '')))
    reasons.push('it uses Animated in an unlisted way');
  const targets = [];
  for (const entry of imports) {
    const { from } = entry;
    if (!from.startsWith('.')) {
      // A picture part that is approved already may stay where it is loaded. A
      // changed file cannot give it a new address; see the words below.
      const reason = packageReason(entry, test, loaded ? 'Image' : undefined);
      if (reason) reasons.push(reason);
    } else if (!resolveBeside(path, from).startsWith(APP)) {
      // Data on the stop list equals the approved data.
      const data = resolveBeside(path, from);
      if (!loaded || !data.endsWith('.json') || outsideKind(data) !== 'stop')
        reasons.push(`it imports ${from} from outside the app`);
    } else {
      const found = targetsOf(path, from, files);
      if (!found.length) reasons.push(`${from} is not in the commit`);
      targets.push(...found);
    }
  }
  return { reasons, targets };
}

/** Why a file may not be loaded, judged by its place and its own text. */
function loadReasons(path, files) {
  const kind = harmlessKind(path);
  if (kind === 'image') return { reasons: [], targets: [] };
  const shared = isSharedLogic(path);
  if (kind !== 'code' && !shared)
    return { reasons: ['it is not on the harmless list'], targets: [] };
  const text = files.read(path);
  if (shared && path.endsWith('.json'))
    return { reasons: namedWords(text, ADDRESS), targets: [] };
  const { reasons, targets } = readFile(path, text, files, { loaded: true });
  // Shared logic is off the list, so its words count wherever it is loaded. It
  // may compare addresses; those it holds are approved.
  if (shared) reasons.push(...namedWords(text, ADDRESS));
  return { reasons, targets };
}

const LOADED = new WeakMap();

/**
 * Why the imports of a file need an approval, followed to the last file they
 * load. `files.within(folder)` lists the tracked files under a folder and
 * `files.read(path)` returns their text.
 */
export function importReasons(path, text, files) {
  if (!LOADED.has(files)) LOADED.set(files, new Map());
  const known = LOADED.get(files);
  const test = isTestFile(path);
  const { reasons, targets } = readFile(path, text, files);
  const seen = new Set([path]);
  const queue = [...targets];
  while (queue.length) {
    const target = queue.pop();
    if (seen.has(target)) continue;
    seen.add(target);
    if (isTestFile(target)) {
      if (!test) reasons.push(`it imports the test file ${target}`);
      continue;
    }
    if (!known.has(target)) known.set(target, loadReasons(target, files));
    const loaded = known.get(target);
    if (loaded.reasons.length)
      reasons.push(`it loads ${target}: ${loaded.reasons[0]}`);
    queue.push(...loaded.targets);
  }
  return [...new Set(reasons)];
}

const ADDRESS = 'an address';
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
  // A folder such as `src/ui` in a comment is no picture source.
  ['src', /\bsrc\b(?!\/[\w.])|srcset/iu],
  ['prefetch', /prefetch/iu],
  ['getSize', /getSize/u],
  ['url()', /\burl\s*\(/iu],
  // Any approved picture or link part would load an address it is given.
  [ADDRESS, /https?\s*:|:\/\//iu],
  [
    'hidden access',
    /\beval\b|\bFunction\s*\(|\bglobalThis\b|(?<![\w-])global(?=\s*(?:[.[?;,)=}]|as\b))|(?<![\w-])self(?![\w-]|[ \t]+(?!as\b|satisfies\b|in\b|instanceof\b)[a-z])|\bwindow\s*[.[]|\b__[rd]\b|_\$\$_|\bconstructor\s*[.[(]/u,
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

/** `except` names one entry that does not count. */
function namedWords(text, except) {
  const plain = decode(text);
  return WORDS.filter(
    ([name, pattern]) =>
      name !== except && (pattern.test(text) || pattern.test(plain))
  ).map(([name]) => `its text names ${name}`);
}

/** Why the words of a file need an approval. A test may use any address. */
export function wordReasons(path, text) {
  return namedWords(text, isTestFile(path) ? ADDRESS : undefined);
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
