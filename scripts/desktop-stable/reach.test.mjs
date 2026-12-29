// Everything that the signed run starts has to be here: each script and file,
// each name that one script takes from another, and each word for the helper
// that reads and presses. None of these steps runs before the app is signed.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import test from 'node:test';

const root = join(import.meta.dirname, '../..');
const WORKFLOW = '.github/workflows/desktop-stable-one-off.yaml';
const HELPER = 'scripts/desktop-nightly/hands.swift';
const read = (path) => readFileSync(join(root, path), 'utf8');
const found = (text, pattern) => [...text.matchAll(pattern)].map(([, a]) => a);
/** Code without its comments, which may name anything. */
const codeOf = (path) => read(path).replace(/^\s*(?:\/\/|\/?\*).*$/gmu, '');

const IMPORT = /\b(?:import|export)\s*\{([^}]*)\}\s*from\s*'(\.[^']+)'/gu;
/** What a script loads, and what it names beside itself. */
function namedIn(path) {
  const code = codeOf(path);
  const files = [
    ...found(code, /\bfrom\s*'(\.[^']+)'/gu),
    ...found(code, /\bimport\(?\s*'(\.[^']+)'/gu),
    ...found(code, /import\.meta\.dirname,\s*'([^']+\.\w+)'/gu),
    ...found(code, /new URL\(\s*'(\.[^']+\.\w+)',\s*import\.meta\.url/gu),
  ];
  // Code of the app, which some scripts only write into its tests.
  const own = files.filter((file) => !file.endsWith('.ts'));
  return own.map((file) => normalize(join(dirname(path), file)));
}

/** From the steps of the workflow on, through all that they load. */
function reached() {
  const steps = found(
    read(WORKFLOW),
    /\b(?:[\w-]+\/)?(scripts\/[\w./-]+\.(?:mjs|js|swift|sh))\b/gu
  );
  const all = new Set();
  const next = [...steps];
  while (next.length) {
    const path = next.pop();
    if (all.has(path)) continue;
    all.add(path);
    if (existsSync(join(root, path)) && /\.m?js$/u.test(path))
      next.push(...namedIn(path));
  }
  return [...all].sort();
}
const paths = reached();
const scripts = paths.filter((path) => /\.m?js$/u.test(path));

test('every script and file of the signed run is here', () => {
  for (const path of [
    'scripts/desktop-stable/use.mjs',
    'scripts/desktop-stable/by-hand.mjs',
    'scripts/desktop-stable/menu.swift',
    'scripts/desktop-idle/trial.mjs',
    'scripts/desktop-canary/signed-use/mac.mjs',
    HELPER,
  ])
    assert.ok(paths.includes(path), `${path} is not reached`);
  assert.deepEqual(
    paths.filter((path) => !existsSync(join(root, path))),
    []
  );
});

test('every name that a script takes from another one is there', () => {
  const missing = [];
  let count = 0;
  for (const path of scripts)
    for (const [, names, from] of codeOf(path).matchAll(IMPORT)) {
      const source = normalize(join(dirname(path), from));
      if (!/\.m?js$/u.test(source)) continue;
      const code = codeOf(source);
      const given = new Set([
        ...found(
          code,
          /^export\s+(?:async\s+)?(?:const|let|class|function\*?)\s+(\w+)/gmu
        ),
        ...found(code, /^export\s*\{([^}]*)\}/gmu).flatMap((list) =>
          list.split(',').map((one) =>
            one
              .trim()
              .split(/\s+as\s+/u)
              .at(-1)
          )
        ),
        ...found(code, /^module\.exports = \{([^}]*)\}/gmu).flatMap((list) =>
          list.split(',').map((one) => one.trim().split(':')[0])
        ),
        ...found(code, /^export\s+const\s*[[{]([^=]*)[\]}]\s*=/gmu).flatMap(
          (list) => list.split(',').map((one) => one.trim().split(':').at(-1))
        ),
      ]);
      for (const one of names.split(',')) {
        const name = one.trim().split(/\s+as\s+/u)[0];
        if (!name) continue;
        count += 1;
        if (!given.has(name)) missing.push(`${path}: ${name} of ${source}`);
      }
    }
  assert.ok(count > 100, 'The names were not read');
  assert.deepEqual(missing, []);
});

test('the helper knows every word that the scripts say to it', () => {
  const helper = codeOf(HELPER);
  const known = new Set([
    ...found(helper, /words\[0\] == "(\w+)"/gu),
    ...found(helper, /^case (?:"\w+" where [^:"]*, )?"(\w+)" where/gmu),
    ...found(helper, /^case "(\w+)" where/gmu),
  ]);
  const said = new Map();
  for (const path of scripts) {
    const code = codeOf(path).replaceAll(".split(':')[1]", '');
    for (const word of [
      ...found(code, /\.(?:hands|asked)\(\s*'(\w+)'/gu),
      ...found(code, /\bPATHS\.hands,[^';]*'(\w+)'/gu),
      ...found(code, /\[String\(this\.pid\), '(\w+)'/gu),
      // A list of words, each with what to look for.
      ...found(code, /\[verb, words\] of \[([^;]*?)\n\s*\]\)/gu).flatMap(
        (list) => found(list, /\[\s*'(\w+)',/gu)
      ),
    ])
      said.set(word, path);
  }
  for (const word of ['windows', 'prompts', 'press', 'click', 'key', 'only'])
    assert.ok(said.has(word), `${word} was not found in the scripts`);
  assert.deepEqual(
    [...said].filter(([word]) => !known.has(word)),
    []
  );
});
