import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The shared design of Tuturuuu gives Lumen's page its colours, corners and
 * shadows. After a change there, run `bun run look`. A test compares the two.
 */
const SHARED = new URL(
  '../../../../packages/ui/src/sorbet.css',
  import.meta.url
);
const MADE = new URL('../src/main/lumen/look-colours.ts', import.meta.url);

export type Values = Map<string, string>;

const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const valuesIn = (block: string): Values =>
  new Map(
    [...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [
      name ?? '',
      (value ?? '').replace(/\s+/g, ' ').trim(),
    ])
  );

/** The rules of a style sheet that hold no other rule. */
export const rulesIn = (css: string): { selector: string; values: Values }[] =>
  [...withoutComments(css).matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(
    ([, selector, block]) => ({
      selector: (selector ?? '').replace(/\s+/g, ' ').trim(),
      values: valuesIn(block ?? ''),
    })
  );

/** Sizes for a phone and times stay Lumen's: it slows down on its own. */
const isLook = ([name, value]: [string, string]) =>
  /#[\da-f]{3,8}\b|\brgba?\(|^var\(--(?!motion)/i.test(value) ||
  /radius/.test(name);

export function sharedLook(css = readFileSync(SHARED, 'utf8')) {
  const rules = rulesIn(css);
  const look = (selector: string): Values => {
    const found = rules.filter((rule) => rule.selector === selector);
    const values = new Map(
      found.flatMap((rule) => [...rule.values]).filter(isLook)
    );
    if (values.size < 30) throw new Error(`The shared ${selector} has changed`);
    return values;
  };
  return {
    light: look(':root[data-ui="sorbet"]'),
    dark: look(':root[data-ui="sorbet"].dark'),
  };
}

/** Lumen has the same rules in an older copy, so these must weigh more. */
const LUMEN = ":root[data-ui='sorbet'][data-ui]:not([data-sorbet-preset])";

export function lookColours({ light, dark } = sharedLook()): string {
  const rule = (selector: string, values: Values) =>
    `${selector} {\n${[...values].map(([name, value]) => `  ${name}: ${value};`).join('\n')}\n}`;
  return `${rule(LUMEN, light)}\n${rule(`${LUMEN}.dark`, dark)}`;
}

export const lookFile = () =>
  `// Made from packages/ui/src/sorbet.css by \`bun run look\`. Don't change it here.\nexport const LOOK_COLOURS = \`${lookColours()}\`;\n`;

if (process.argv[1] === fileURLToPath(import.meta.url))
  writeFileSync(MADE, lookFile());
