const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { dirname, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { test } = require('node:test');
const { existsSync, readFileSync, realpathSync } = require('node:fs');
const root = resolve(__dirname, '..');
const mail = createRequire(resolve(root, 'apps/mail/package.json'));
const mailauth = createRequire(mail.resolve('mailauth'));
function findDependency(parent, name) {
  const manifest = parent.resolve
    .paths(name)
    .map((directory) => resolve(directory, name, 'package.json'))
    .find(existsSync);
  return manifest ? createRequire(manifest) : undefined;
}
function dependencyRequire(parent, name) {
  const found = findDependency(parent, name);
  assert.ok(found, `Installed consumer dependency is missing: ${name}`);
  return found;
}
// The iMessage adapter's Photon chain (the only @grpc/grpc-js consumer) is
// platform-specific and absent from Linux installs, where gRPC is unreachable.
const ai = createRequire(resolve(root, 'packages/ai/package.json'));
const imessage = findDependency(ai, 'chat-adapter-imessage');
const spectrum = imessage && findDependency(imessage, 'spectrum-ts');
const photon =
  spectrum && findDependency(spectrum, '@photon-ai/advanced-imessage');
test('security dependency overrides retain consumer behavior', async () => {
  const Joi = mailauth('joi');
  const schema = Joi.object({
    email: Joi.string().email().required(),
    url: Joi.string()
      .uri({ scheme: ['https'] })
      .required(),
  });
  assert.equal(
    schema.validate({ email: 'person@example.com', url: 'https://example.com' })
      .error,
    undefined
  );
  assert.ok(schema.validate({ email: 'bad', url: 'javascript:bad' }).error);
  const nodemailer = mailauth('nodemailer');
  const transport = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: 'unix',
  });
  const message = await transport.sendMail({
    from: 'sender@example.com',
    to: 'Person <person@example.com>',
    subject: 'Security patch compatibility',
    text: 'Body',
  });
  assert.deepEqual(message.envelope.to, ['person@example.com']);
  assert.match(
    message.message.toString(),
    /Subject: Security patch compatibility/
  );
  transport.close();
  console.log(
    'PASS mailauth Joi validation and Nodemailer MIME/envelope composition'
  );
  const web = createRequire(resolve(root, 'apps/web/package.json'));
  // Excalidraw moved from apps/web into @tuturuuu/whiteboard (36f4b2b722).
  const whiteboard = createRequire(
    resolve(root, 'packages/whiteboard/package.json')
  );
  const excalidraw = createRequire(
    whiteboard.resolve('@excalidraw/excalidraw')
  );
  const mermaid = dependencyRequire(
    excalidraw,
    '@excalidraw/mermaid-to-excalidraw'
  );
  const nanoid = await import(pathToFileURL(mermaid.resolve('nanoid')).href);
  const id = nanoid.nanoid(21);
  assert.equal(id.length, 21);
  assert.match(id, /^[\w-]+$/);
  console.log('PASS Excalidraw consumer resolves ESM Nanoid 5');
  const ui = createRequire(resolve(root, 'packages/ui/package.json'));
  const typography = createRequire(ui.resolve('@tailwindcss/typography'));
  const parser = typography('postcss-selector-parser');
  assert.equal(
    parser((selectors) =>
      selectors.walkClasses((c) => {
        c.value = 'patched';
      })
    ).processSync('.old > a:hover'),
    '.patched > a:hover'
  );
  console.log('PASS Tailwind typography selector-parser 7 mutation');
  const math = dependencyRequire(web, '@streamdown/math');
  const katex = math('katex');
  assert.match(katex.renderToString('x^2', { throwOnError: true }), /katex/);
  console.log('PASS Streamdown KaTeX consumer math rendering');
  const firebase = createRequire(web.resolve('firebase-admin'));
  const storage = createRequire(firebase.resolve('@google-cloud/storage'));
  const gaxios = createRequire(storage.resolve('gaxios'));
  const uuid = gaxios('uuid');
  const value = uuid.v4();
  assert.equal(uuid.validate(value), true);
  assert.equal(uuid.version(value), 4);
  console.log('PASS Google Storage gaxios UUID 11 consumer generation');
});

test(
  'patched gRPC retains Photon consumer loopback behavior',
  {
    skip: photon
      ? false
      : 'Photon iMessage chain is not installed on this platform',
  },
  async () => {
    const grpc = photon('@grpc/grpc-js');
    const serialize = (x) => Buffer.from(JSON.stringify(x));
    const deserialize = (x) => JSON.parse(x.toString());
    const service = {
      echo: {
        path: '/security.Compatibility/Echo',
        requestStream: false,
        responseStream: false,
        requestSerialize: serialize,
        requestDeserialize: deserialize,
        responseSerialize: serialize,
        responseDeserialize: deserialize,
      },
    };
    const server = new grpc.Server();
    server.addService(service, {
      echo: (call, cb) => cb(null, { value: call.request.value }),
    });
    const port = await new Promise((res, rej) =>
      server.bindAsync(
        '127.0.0.1:0',
        grpc.ServerCredentials.createInsecure(),
        (err, port) => (err ? rej(err) : res(port))
      )
    );
    const Client = grpc.makeGenericClientConstructor(service, 'Compatibility');
    const client = new Client(
      `127.0.0.1:${port}`,
      grpc.credentials.createInsecure()
    );
    try {
      const result = await new Promise((res, rej) =>
        client.echo(
          { value: 'roundtrip' },
          { deadline: new Date(Date.now() + 5000) },
          (err, result) => (err ? rej(err) : res(result))
        )
      );
      assert.deepEqual(result, { value: 'roundtrip' });
    } finally {
      client.close();
      server.forceShutdown();
    }
    console.log('PASS Photon ancestry gRPC loopback unary roundtrip');
  }
);

// Void's Drizzle Kit pulls the deprecated @esbuild-kit loader, which pins
// esbuild ~0.18 (GHSA-67mh-4wv8-2f99). The override must keep its transform API.
test('esbuild-kit consumer transforms TypeScript on patched esbuild', () => {
  // Follow the isolated linker's store paths so hoisted root copies cannot
  // satisfy a transitive lookup the real consumer would not see.
  const storeRequire = (parent, name) =>
    createRequire(
      realpathSync(dependencyRequire(parent, name).resolve(`./package.json`))
    );
  const apps = createRequire(resolve(root, 'apps/apps/package.json'));
  const kit = [
    'void',
    'drizzle-kit',
    '@esbuild-kit/esm-loader',
    '@esbuild-kit/core-utils',
  ].reduce(storeRequire, apps);
  const [major, minor] = kit('esbuild/package.json').version.split('.');
  assert.ok(Number(major) > 0 || Number(minor) >= 25, 'esbuild >= 0.25.0');
  const { code } = kit('@esbuild-kit/core-utils').transformSync(
    'const answer: number = 42; export default answer;',
    resolve(root, 'fixture.ts'),
    { format: 'cjs' }
  );
  assert.equal(
    new Function('module', 'exports', `${code}; return module.exports;`)(
      { exports: {} },
      {}
    ).default,
    42
  );
  console.log('PASS esbuild-kit TypeScript transform on patched esbuild');
});

// The standalone OpenCode plugin lockfile has no tracked manifest, so a local
// OpenCode reinstall can silently restore toml 4.x (GHSA-4qx8-w7c3-pj3p,
// GHSA-9j65-hcg3-gc64, GHSA-9qmh-m7c6-f92p). Regenerate it with a temporary
// manifest that overrides toml instead of committing the downgrade.
test('OpenCode plugin lockfile keeps patched toml', () => {
  const lock = JSON.parse(
    readFileSync(resolve(root, '.opencode/package-lock.json'), 'utf8')
  );
  const entries = Object.entries(lock.packages).filter(([path]) =>
    /(^|\/)node_modules\/toml$/.test(path)
  );
  assert.ok(entries.length > 0, 'toml entry is present in the lockfile');
  for (const [path, { version }] of entries) {
    const [major, minor, patch] = version.split('.').map(Number);
    assert.ok(
      major > 5 || (major === 5 && (minor > 0 || patch >= 1)),
      `${path} must be toml >= 5.0.1, found ${version}`
    );
  }
});

// The patched domutils 4 and parse5 8 are ESM only. Parse real HTML through the
// CommonJS entry of each consumer that an override moves across a major version.
// cheerio-select and css-select 5 read isTag from domutils, which 4.x does not
// export, so patches/ takes it from domhandler.
test('HTML parser overrides retain consumer behavior', () => {
  const html =
    '<!doctype html><title>T</title><ul><li class="a">one</li><li>two &amp; 2</li></ul>';
  const from = (path) => createRequire(resolve(root, path, 'package.json'));
  // Nested dependencies resolve from the isolated linker's store path.
  const nested = (parent, name) =>
    createRequire(
      realpathSync(dependencyRequire(parent, name).resolve('./package.json'))
    );

  const cheerio = from('apps/teach');
  for (const entry of ['cheerio', 'cheerio/slim']) {
    const $ = cheerio(entry).load(html);
    assert.equal($('ul > li.a + li').text(), 'two & 2', entry);
    assert.equal($('li:first').next().text(), 'two & 2', entry);
    $('li.a').remove();
    assert.equal($('li').length, 1, entry);
    assert.match($.html(), /<li>two &amp; 2<\/li>/, entry);
  }

  const render = nested(from('apps/web'), '@react-email/render');
  const { convert } = render('html-to-text');
  assert.match(convert(html), /one\s+\*? ?two & 2/);

  const ai = from('packages/ai');
  const matrix = nested(ai, '@beeper/chat-adapter-matrix');
  const { parse } = matrix('node-html-parser');
  assert.equal(parse(html).querySelector('ul > li + li').text, 'two & 2');

  const expo = nested(from('apps/mobile-react-native'), 'jest-expo');
  const { JSDOM } = nested(expo, 'jest-environment-jsdom')('jsdom');
  const { document } = new JSDOM(html).window;
  assert.equal(document.title, 'T');
  assert.equal(document.querySelectorAll('li')[1].textContent, 'two & 2');
  document.body.innerHTML = '<template><b>x</b></template><p>y';
  assert.equal(
    document.body.innerHTML,
    '<template><b>x</b></template><p>y</p>'
  );
  console.log('PASS cheerio, html-to-text, node-html-parser and jsdom parsing');
});

test('patched selector packages match real selectors on domutils 4', async () => {
  const teach = createRequire(resolve(root, 'apps/teach/package.json'));
  const html =
    '<div id="x"><p class="a">1</p><p data-k="v">2</p><section><p><b>3</b></p></section></div><div id="y"><p class="a">4</p></div>';
  const cases = [
    ['b', '3'],
    ['.a', '14'],
    ['[data-k="v"]', '2'],
    ['div section p', '3'],
    ['#x > p', '12'],
    ['p:has(b)', '3'],
    ['p:has(> b)', '3'],
    ['p:not(.a)', '23'],
    ['p.a + p, #y .a', '24'],
  ];
  const builds = [
    teach('cheerio'),
    teach('cheerio/slim'),
    await import(
      pathToFileURL(resolve(teach.resolve('cheerio'), '../../esm/index.js'))
        .href
    ),
  ];
  for (const { load } of builds) {
    const $ = load(html);
    for (const [selector, text] of cases) {
      assert.equal($(selector).text(), text, selector);
    }
    const roots = $('#x, #y').toArray();
    assert.equal(roots.length, 2);
    assert.equal($(roots).find('.a').text(), '14');
    assert.equal($('p:not(.a)', roots).text(), '23');
    assert.equal($(roots).find('p:first').text(), '1');
    assert.equal($(roots).filter(':has(b)').attr('id'), 'x');
    assert.equal($('p').filter('.a:last').text(), '4');
    assert.equal($('b').closest('div').is('#x'), true);
  }

  const ai = createRequire(resolve(root, 'packages/ai/package.json'));
  const { parse } = createRequire(
    realpathSync(
      dependencyRequire(ai, '@beeper/chat-adapter-matrix').resolve(
        './package.json'
      )
    )
  )('node-html-parser');
  const document = parse(html);
  for (const [selector, text] of cases) {
    const found = document.querySelectorAll(selector);
    assert.equal(found.map((node) => node.text).join(''), text, selector);
  }

  // html-to-text has its own selector engine, without :has, :not and
  // descendant combinators.
  const web = createRequire(resolve(root, 'apps/web/package.json'));
  const { convert } = createRequire(
    realpathSync(
      dependencyRequire(web, '@react-email/render').resolve('./package.json')
    )
  )('html-to-text');
  for (const [selector, text] of [
    ['b', '3'],
    ['.a', '14'],
    ['[data-k="v"]', '2'],
    ['section > p', '3'],
    ['#x > p', '12'],
  ]) {
    const baseElements = { selectors: [selector] };
    assert.equal(convert(html, { baseElements }).replace(/\s/g, ''), text);
  }
  console.log('PASS patched selectors in cheerio, node-html-parser and email');
});

// An override pins each patched version. Bun only warns when an update leaves a
// patch unused, so compare the manifest, the lockfile and the patch files.
test('selector patches stay bound to the locked versions', () => {
  const manifest = JSON.parse(
    readFileSync(resolve(root, 'package.json'), 'utf8')
  );
  const lock = readFileSync(resolve(root, 'bun.lock'), 'utf8');
  const locked = (name) => [
    ...new Set(
      [...lock.matchAll(/^ {4}"[^"]+": \["(@?[^@"]+)@([^"]+)"/gmu)]
        .filter((match) => match[1] === name)
        .map((match) => match[2])
    ),
  ];
  for (const [selector, name, version, isPatched] of [
    ['cheerio-select', 'cheerio-select', '2.1.0', () => true],
    ['css-select@5', 'css-select', '5.2.2', (v) => v.startsWith('5.')],
  ]) {
    const key = `${name}@${version}`;
    const file = `patches/${key}.patch`;
    assert.equal(manifest.overrides[selector], version);
    assert.equal(manifest.patchedDependencies[key], file);
    assert.ok(lock.includes(`    "${key}": "${file}",`), key);
    assert.match(readFileSync(resolve(root, file), 'utf8'), /domhandler/);
    assert.deepEqual(locked(name).filter(isPatched), [version]);
  }
  const domutils = locked('domutils');
  assert.ok(domutils.length > 0);
  for (const version of domutils) {
    const [major, minor] = version.split('.').map(Number);
    assert.ok(major > 4 || (major === 4 && minor >= 1), version);
  }
});

test('Mermaid patches cover every locked version', () => {
  const patches = new Set();
  for (const directory of ['.', 'apps/desktop/app/pages', 'apps/lumen/app']) {
    const from = (file) => resolve(root, directory, file);
    const manifest = JSON.parse(readFileSync(from('package.json'), 'utf8'));
    const lock = readFileSync(from('bun.lock'), 'utf8');
    const versions = new Set(
      [...lock.matchAll(/\["mermaid@([^"]+)"/gu)].map((match) => match[1])
    );
    assert.ok(versions.size > 0, directory);
    for (const version of versions) {
      const key = `mermaid@${version}`;
      const file = `patches/${key}.patch`;
      assert.equal(manifest.patchedDependencies[key], file, directory);
      assert.ok(lock.includes(`    "${key}": "${file}",`), directory);
      patches.add(readFileSync(from(file), 'utf8'));
    }
  }
  // Both versions carry the same file, so they share one patch.
  assert.equal(patches.size, 1);
});

/** The files that hold a YAML reader, from all that `entry` can import. */
function yamlReaders(entry) {
  const files = new Set([entry]);
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(
      /(?:from|import)\s*\(?\s*"(\.[^"]+)"/gu
    )) {
      files.add(resolve(dirname(file), match[1]));
    }
  }
  return [...files].filter((file) =>
    readFileSync(file, 'utf8').includes('duplicated mapping key')
  );
}

test('Mermaid reads YAML with its patched js-yaml', async () => {
  // Bun links packages, so continue from where a manifest really is.
  const follow = (from, name) =>
    createRequire(dependencyRequire(from, name).resolve('./package.json'));
  const workspace = (path) =>
    createRequire(resolve(root, path, 'package.json'));
  const excalidraw = workspace('packages/whiteboard').resolve(
    '@excalidraw/excalidraw'
  );
  const consumers = {
    web: workspace('apps/web'),
    workspace: workspace('apps/workspace'),
    rewise: workspace('apps/rewise'),
    streamdown: follow(workspace('packages/ui'), '@streamdown/mermaid'),
    whiteboard: follow(
      createRequire(excalidraw),
      '@excalidraw/mermaid-to-excalidraw'
    ),
  };
  const count = (length) => Array.from({ length }, (_, index) => index + 1);
  const versions = new Set();
  for (const [name, from] of Object.entries(consumers)) {
    versions.add(follow(from, 'mermaid')('./package.json').version);
    const readers = yamlReaders(realpathSync(from.resolve('mermaid')));
    assert.equal(readers.length, 1, name);
    const reader = await import(pathToFileURL(readers[0]).href);
    const read = (source) =>
      reader.load(source, { schema: reader.JSON_SCHEMA });
    assert.deepEqual(read('title: Plan\nconfig:\n  theme: dark'), {
      title: 'Plan',
      config: { theme: 'dark' },
    });
    assert.deepEqual(read('{ shape: rect, label: "First step", w: 120 }'), {
      shape: 'rect',
      label: 'First step',
      w: 120,
    });
    assert.deepEqual(read(`? [${count(3)}]\n: short`), { '1,2,3': 'short' });
    // js-yaml shortens a list with more than 20 items when it is a key.
    assert.deepEqual(read(`? [${count(21)}]\n: long`), {
      [`${count(20)}...`]: 'long',
    });
  }
  assert.deepEqual([...versions].sort(), ['11.17.2', '12.2.0']);
});
