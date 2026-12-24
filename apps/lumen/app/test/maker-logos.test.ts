import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { makerOf } from '../src/ui/components/maker-mark';
import { compileAssets } from '../src/server/assets';

const FOLDER = new URL('../src/ui/brand/makers/', import.meta.url);
const TAGS = ['svg', 'title', 'defs', 'path', 'linearGradient', 'stop'];
const ATTRIBUTES = ['xmlns', 'viewBox', 'fill', 'fill-rule', 'd', 'id', 'offset', 'stop-color', 'gradientUnits', 'x1', 'x2', 'y1', 'y2'];

/** What a logo holds beside plain shapes in plain colours. Everything not named above is refused, so scripts, links, styles and embedded files are too. */
function strange(svg: string): string[] {
  const found: string[] = [];
  const rest = svg.trim().replace(/<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+="[^"<>&]*")*)\s*\/?>/g, (_, closing: string, tag: string, attributes: string) => {
    if (!TAGS.includes(tag) || (closing && attributes)) found.push(tag);
    for (const [, name, value] of attributes.matchAll(/([\w:-]+)="([^"]*)"/g)) {
      const plain = name === 'xmlns' ? value === 'http://www.w3.org/2000/svg' : name === 'fill' || name === 'stop-color' ? /^(?:#[0-9a-f]{3,8}|[a-z]+|url\(#[\w-]+\))$/i.test(value!) : /^[\w\s.,%-]*$/.test(value!);
      if (!ATTRIBUTES.includes(name!) || !plain) found.push(name!);
    }
    return '';
  });
  // Between the elements there is only the name in the title.
  if (!/^[\w ]{0,40}$/.test(rest)) found.push('text');
  return found;
}

const files = readdirSync(FOLDER);

test.each(files)('%s holds only shapes: no script, link, style or embedded file', (name) => {
  expect(name).toMatch(/^[a-z0-9-]+\.svg$/);
  const svg = readFileSync(new URL(name, FOLDER), 'utf8');
  expect(strange(svg)).toEqual([]);
  // The same square for all, so that none looks larger.
  expect(svg).toContain('viewBox="0 0 24 24"');
  expect(svg.length).toBeLessThan(10_000);
});

test('the check finds what a logo must not hold', () => {
  const holding = (inside: string, on = '') => strange(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"${on}><title>Sample</title>${inside}</svg>`);
  expect(holding('<path d="M0 0h1z" fill="#FFF"></path>')).toEqual([]);
  for (const inside of ['<script>x</script>', '<style>a{}</style>', '<image href="data:image/png;base64,AA"/>', '<use href="#a"/>', '<a href="https://example.com"><path d="M0 0"/></a>', '<foreignObject></foreignObject>', '<path d="M0 0" onclick="x()"/>',
    '<path fill="url(https://example.com/a.svg#a)"/>', '<path style="fill:red"/>', '<!-- x -->', '<![CDATA[x]]>', '<path fill=red>', "<path onload='x()'/>", '&lt;', '<animate attributeName="d"/>']) expect(holding(inside)).not.toEqual([]);
  expect(holding('', ' onload="x()"')).toEqual(['onload']);
  expect(strange(`<!DOCTYPE svg><svg></svg>`)).toEqual(['text']);
});

test('every maker shown with a logo has its file in the app', async () => {
  const makers = ['Ai2', 'Alibaba', 'Anthropic', 'Google', 'Meta', 'Mistral', 'NVIDIA', 'OpenAI', 'Recursive', 'Thinking Machines'].map(makerOf).filter(({ logo }) => logo);
  expect(makers.length).toBeGreaterThan(0);
  const assets = await compileAssets();
  for (const { key } of makers) {
    const asset = assets[`/assets/maker-${key}.svg`];
    expect(asset?.type).toBe('image/svg+xml');
    expect(await (asset!.body as Blob).text()).toBe(readFileSync(new URL(`${key}.svg`, FOLDER), 'utf8'));
  }
}, 60_000);
