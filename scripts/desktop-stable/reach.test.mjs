// Everything that the signed run starts has to be here: each script and file,
// each name that one script takes from another, and each word for the helper
// that reads and presses. None of these steps runs before the app is signed.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import test from 'node:test';

const root = join(import.meta.dirname, '../..');
const WORKFLOWS = ['one-off', 'recheck'].map(
  (name) => `.github/workflows/desktop-stable-${name}.yaml`
);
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
function reached(workflows = WORKFLOWS) {
  const steps = found(
    workflows.map(read).join('\n'),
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
    'scripts/desktop-stable/recheck.mjs',
    'scripts/desktop-stable/not-public.mjs',
    'scripts/desktop-stable/recheck-receipt.mjs',
    'scripts/desktop-idle/visibility.mjs',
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

/** Removes a made-up key, and `call` asks only the engine on the same Mac. */
const KEY_REMOVAL =
  "const path = `keys/openai/slots/${slot}`;\n  const { status, value } = await call(session, 'DELETE', path);";

test('the repeat cannot reach a script that deletes artifacts', () => {
  const repeat = reached(['.github/workflows/desktop-stable-recheck.yaml']);
  assert.ok(repeat.includes('scripts/desktop-stable/not-public.mjs'));
  assert.ok(repeat.includes('scripts/desktop-stable/recheck-receipt.mjs'));
  assert.ok(!repeat.includes('scripts/desktop-stable/cleanup.mjs'));
  for (const path of repeat)
    if (/\.(?:m?js|sh|swift)$/u.test(path))
      assert.doesNotMatch(
        path === 'scripts/desktop-stable/made-up.mjs'
          ? codeOf(path).replace(KEY_REMOVAL, '')
          : codeOf(path),
        /\bDELETE\b|deleteArtifact|delete-artifact/u,
        path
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
      ...found(code, /\.askedWithin\(\s*\w+,\s*'(\w+)'/gu),
      ...found(code, /\bPATHS\.hands,[^';]*'(\w+)'/gu),
      ...found(code, /\[String\(this\.pid\), '(\w+)'/gu),
      // A list of words, each with what to look for.
      ...found(code, /\[verb, words\] of \[([^;]*?)\n\s*\]\)/gu).flatMap(
        (list) => found(list, /\[\s*'(\w+)',/gu)
      ),
    ])
      said.set(word, path);
  }
  for (const word of [
    'windows',
    'prompts',
    'press',
    'click',
    'key',
    'only',
    'chat',
    'composer',
  ])
    assert.ok(said.has(word), `${word} was not found in the scripts`);
  assert.deepEqual(
    [...said].filter(([word]) => !known.has(word)),
    []
  );
});

test('a cached field followed by two cover hits must use the cover', () => {
  const helper = codeOf(HELPER);
  const confirm = helper.split('func confirmedHit(')[1].split('\n}')[0];
  assert.deepEqual(
    confirm
      .split('\n')
      .slice(1)
      .map((line) => line.trim()),
    [
      '_ = hit()',
      'Thread.sleep(forTimeInterval: 0.3)',
      'let second = hit()',
      'Thread.sleep(forTimeInterval: 0.3)',
      'let third = hit()',
      'guard let second, let third, CFEqual(second, third) else { return nil }',
      'return third',
    ]
  );
  const centre = 'let top = confirmedHit({ hit(box.midX, box.midY) }) {';
  assert.ok(helper.includes(centre));
  const [walk, missing] = helper.split(centre)[1].split('} else {');
  assert.ok(walk.includes('var node = top'));
  assert.match(missing, /^\s*complete = false/u);
  assert.ok(helper.includes('points.compactMap { hit($0.0, $0.1) }'));
});

test('Chat reports identity along the parent chain of the third centre hit', () => {
  const body = codeOf(HELPER)
    .split('let top = confirmedHit({ hit(box.midX, box.midY) }) {')[1]
    .split('} else {')[0];
  assert.match(body, /var node = top\s+for _ in 0\.\.<64 \{/u);
  assert.ok(body.includes('let same = CFEqual(node, composer)'));
  assert.ok(body.includes('hitPath.append(["role": role, "field": same])'));
  assert.deepEqual(found(body, /value\(node, "(\w+)"\)/gu), [
    'AXRole',
    'AXParent',
  ]);
  assert.ok(body.includes('node = parent as! AXUIElement'));
  assert.doesNotMatch(body, /\b(?:names|focused|click|type|press|hit)\(/u);
  assert.ok(codeOf(HELPER).includes('"hitPath": hitPath'));
});

test('the composer waits for a late value without sending input again', () => {
  const body = codeOf(HELPER)
    .split('case "composer" where words.count == 5:')[1]
    .split('\ncase ')[0];
  const [limit, loop] = body.split('repeat {');
  assert.ok(limit.includes('Double(words[2]), seconds > 0, seconds <= 5'));
  assert.ok(
    limit.includes('deadline = ProcessInfo.processInfo.systemUptime + seconds')
  );
  const [poll, timeout] = loop.split(
    '} while ProcessInfo.processInfo.systemUptime < deadline'
  );
  // A late focus or value must be read afresh, with every condition in
  // the same iteration. A wrong or missing value cannot count as empty.
  for (const check of [
    'value(app, "AXFocusedUIElement")',
    '["AXTextArea", "AXTextField"].contains(role)',
    'names(e).contains(words[3])',
    '(value(e, "AXValue") as? String) == words[4]',
    'NSWorkspace.shared.frontmostApplication?.processIdentifier == pid',
    'ProcessInfo.processInfo.systemUptime < deadline',
  ])
    assert.ok(poll.split('end("composer", 0)')[0].includes(check), check);
  assert.deepEqual(poll.match(/end\([^\n]+/gu), ['end("composer", 0)']);
  assert.ok(poll.includes('Thread.sleep(forTimeInterval: min(0.2, left))'));
  assert.equal(timeout.trim(), 'end("wrong focus or value", 1)');
  assert.doesNotMatch(body, /\b(?:press|click|type|send)\(/u);

  const trial = codeOf('scripts/desktop-idle/trial.mjs');
  assert.ok(
    trial.includes(
      "app.askedWithin(5000, 'composer', '5', composerName, expected) === 'composer'"
    )
  );
  assert.ok(trial.includes('focus: (expected) => composer(app, expected)'));
  assert.ok(trial.includes("which === 'clean' && !composer(app, '')"));
  // The signing run and a repeat look at the chat in the same way.
  assert.doesNotMatch(trial, /SIGNING_RUN|hasOnly/u);
});
