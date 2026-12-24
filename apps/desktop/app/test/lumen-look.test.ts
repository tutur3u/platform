import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import {
  lookFile,
  rulesIn,
  sharedLook,
  type Values,
} from '../packaging/look-colours.ts';
import { LOOK, LOOK_STYLE, takeLook } from '../src/main/lumen/look.ts';

const SECRET = 'a'.repeat(43);
const LUMEN = new URL('../../../lumen/app/src/ui/', import.meta.url);
const { light, dark } = sharedLook();

test('the colours are those of the shared design', () => {
  const made = new URL('../src/main/lumen/look-colours.ts', import.meta.url);
  assert.equal(readFileSync(made, 'utf8'), lookFile(), 'run `bun run look`');
  assert.match(LOOK_STYLE, /--background: #/);
  // It lies in the page's own rules, so it may bring nothing from elsewhere.
  assert.doesNotMatch(LOOK_STYLE, /url\(|@import|https?:/);
});

/** Lumen's own colours that stay, and why. */
const STAY: [RegExp, string][] = [
  [/^--graph-\d$/, 'eight groups that colour-blind people can tell apart'],
  [/^--entry-\d$/, 'the same colours, for the parts of an entry'],
  [/^--maker(?:-ink)?$/, 'the makers of AI models'],
  [/^--elevation-shadow(?:-strong)?$/, 'made from the background'],
  [/^--tw-ring-/, 'no ring at all'],
  [/^--row-shade$/, 'the yellow of a text marker, on a row that was found'],
];
/** Pictures of a look, looks that nobody can choose here, and the old one. */
const NOT_HERE = /-preview|data-sorbet-preset|data-ui=['"]classic|^html$/;
const isColour = (value: string) =>
  /#[\da-f]{3,8}\b|\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\((?!from)/i.test(
    value
  );

const lumenRules = readdirSync(LUMEN, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.css'))
  .flatMap((name) => rulesIn(readFileSync(new URL(name, LUMEN), 'utf8')));

function notMapped(rules: { selector: string; values: Values }[]): string[] {
  const names = rules
    .filter(({ selector }) => !NOT_HERE.test(selector))
    .flatMap(({ values }) => [...values])
    .filter(([, value]) => isColour(value))
    .map(([name]) => name);
  return [...new Set(names)].filter(
    (name) => !light.has(name) && !STAY.some(([own]) => own.test(name))
  );
}

test('every colour of Lumen comes from the shared design or has a reason', () => {
  assert.ok(lumenRules.length > 200, 'Lumen’s styles were not found');
  assert.deepEqual(notMapped(lumenRules), []);
  const added = rulesIn(':root { --brand-new: #123456; }');
  assert.deepEqual(notMapped(added), ['--brand-new']);
  // What only one of the two modes had would stay light in the dark.
  for (const name of dark.keys()) assert.ok(light.has(name), name);
  for (const [name, value] of light)
    if (value.startsWith('#')) assert.ok(dark.has(name), name);
});

function luminance(values: Values, name: string): number {
  let value = values.get(name) ?? light.get(name) ?? '';
  for (let at = /^var\((--[\w-]+)\)$/.exec(value); at;) {
    value = values.get(at[1] ?? '') ?? light.get(at[1] ?? '') ?? '';
    at = /^var\((--[\w-]+)\)$/.exec(value);
  }
  assert.match(value, /^#[\da-f]{6}$/i, name);
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
    const part = Number.parseInt(value.slice(at, at + 2), 16) / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

test('words and edges can be read in light and dark', () => {
  const grounds = ['--background', '--card', '--popover', '--secondary'];
  const words = ['--foreground', '--muted-foreground', '--destructive'];
  const signs = [1, 2, 3, 4, 5].map((at) => `--chart-${at}`);
  const pairs: [string, string, number][] = [
    ...grounds.flatMap((ground) => [
      ...[...words, '--success', '--warning', '--info'].map(
        (word): [string, string, number] => [word, ground, 4.5]
      ),
      ...['--ring', ...signs].map((sign): [string, string, number] => [
        sign,
        ground,
        3,
      ]),
    ]),
    ['--primary-foreground', '--primary', 4.5],
    ['--destructive-foreground', '--destructive', 4.5],
    ['--accent-foreground', '--accent', 4.5],
    ['--sidebar-foreground', '--sidebar-background', 4.5],
    ['--sidebar-accent-foreground', '--sidebar-accent', 4.5],
    ['--sorbet-field-stroke', '--card', 3],
  ];
  for (const [mode, values] of Object.entries({ light, dark }))
    for (const [word, ground, least] of pairs) {
      const [high = 0, low = 0] = [
        luminance(values, word),
        luminance(values, ground),
      ].sort((a, b) => b - a);
      const ratio = (high + 0.05) / (low + 0.05);
      assert.ok(ratio >= least, `${mode}: ${word} on ${ground} is ${ratio}`);
    }
});

/** An engine that keeps settings, and what it was asked. */
async function anEngine(t: test.TestContext, answer?: RequestListener) {
  const saved: Record<string, string> = {
    'lumen.textSize': '120',
    'lumen.language': 'vi',
    'lumen.design': 'classic',
    'lumen.classicPalette': 'growth',
    'lumen.theme': 'light',
  };
  const asked: { method?: string; url?: string; body: string }[] = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const part of request) body += part;
    const { method, url, headers } = request;
    asked.push({ method, url, body });
    if (answer) return answer(request, response);
    if (headers['x-lumen-token'] !== SECRET)
      return response.writeHead(401).end();
    if (method === 'PATCH') Object.assign(saved, JSON.parse(body));
    response.end(JSON.stringify(method === 'PATCH' ? {} : saved));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return { asked, saved, origin: `http://127.0.0.1:${port}` };
}

test('only the look changes, once, and every other setting stays', async (t) => {
  const { asked, saved, origin } = await anEngine(t);
  const before = { ...saved };
  assert.equal(await takeLook({ origin, secret: SECRET }), true);
  assert.deepEqual(saved, { ...before, ...LOOK });
  assert.equal(saved['lumen.textSize'], '120');
  assert.equal(saved['lumen.language'], 'vi');
  assert.deepEqual(
    asked.map(({ method, url }) => `${method} ${url}`),
    ['GET /api/preferences', 'PATCH /api/preferences']
  );
  assert.deepEqual(JSON.parse(asked[1]?.body ?? ''), LOOK);
  // The next start finds it as it is, so nothing is written again.
  assert.equal(await takeLook({ origin, secret: SECRET }), true);
  assert.equal(asked.length, 3);
});

test('without an answer Lumen still opens, and soon', async (t) => {
  const refuses = await anEngine(t);
  const secret = 'b'.repeat(43);
  assert.equal(await takeLook({ origin: refuses.origin, secret }), false);
  assert.equal(
    refuses.asked.length,
    1,
    'a refusal is not followed by a change'
  );

  const nonsense = await anEngine(t, (_request, response) => {
    response.end('not a setting');
  });
  const { origin } = nonsense;
  assert.equal(await takeLook({ origin, secret: SECRET }), false);

  // The secret must not follow a redirect.
  const other = await anEngine(t);
  const leads = await anEngine(t, (_request, response) => {
    response.writeHead(307, { location: `${other.origin}/api/preferences` });
    response.end();
  });
  assert.equal(await takeLook({ origin: leads.origin, secret: SECRET }), false);
  assert.equal(other.asked.length, 0);

  const silent = await anEngine(t, () => {});
  const since = Date.now();
  assert.equal(
    await takeLook({ origin: silent.origin, secret: SECRET }),
    false
  );
  assert.ok(Date.now() - since < 4_000);
});
