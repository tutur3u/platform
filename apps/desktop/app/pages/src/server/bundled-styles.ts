import type { BunPlugin } from 'bun';
import { join } from 'node:path';

/** A change made exactly once in its file, or wherever it is found. */
type Change = [from: string | RegExp, to: string, where?: 'anywhere'];

const PAGE_STYLE = join(import.meta.dir, '..', 'ui', 'page-style.ts');

/**
 * Lumen's page takes styles from its own stylesheet only (`style-src 'self'`), so a style element
 * that a library adds is refused and its look is silently lost. These changes take such elements out
 * of the bundle. What they said is in `src/ui/styles.css`, or in a sheet that `page-style.ts` adds.
 * The policy refuses code made from text as well, so what asks for that is switched off here too.
 */
const CHANGES: Array<{ file: RegExp; changes: Change[] }> = [
  // styles.css imports the same rules from sonner/dist/styles.css.
  { file: /[\\/]sonner[\\/]dist[\\/]index\.mjs$/, changes: [[/^__insertCSS\(".*"\);?$/m, '']] },
  // styles.css has this one rule.
  {
    file: /[\\/]@radix-ui[\\/]react-select[\\/]dist[\\/]index\.mjs$/,
    changes: [[/\/\* @__PURE__ \*\/ jsx\(\s*"style",\s*\{\s*dangerouslySetInnerHTML: \{\s*__html: `[^`]*`\s*\},\s*nonce\s*\}\s*\),/, '']],
  },
  // Mermaid measures its words on the page before Lumen shows the drawing as an image. Its rules apply
  // from a sheet meanwhile, and a mark keeps the place where the finished drawing gets them as text.
  {
    file: /[\\/]mermaid[\\/]dist[\\/]mermaid\.core\.mjs$/,
    changes: [
      ['var SECURITY_LVL_SANDBOX = "sandbox";', `import { addPageStyle } from ${JSON.stringify(PAGE_STYLE)};\nvar SECURITY_LVL_SANDBOX = "sandbox";`],
      ['const style1 = document.createElement("style");', 'const style1 = document.createComment("rules"); var dropRules = addPageStyle(rules);'],
      ['style1.innerHTML = rules;', ''],
      ['  }, "removeTempElements");', '    dropRules?.();\n  }, "removeTempElements");'],
      ['let code = root.select(enclosingDivID_selector).node().innerHTML;', 'let code = root.select(enclosingDivID_selector).node().innerHTML.replace("<!--rules-->", () => "<style>" + rules + "</style>");'],
    ],
  },
  // A style written as an attribute is refused as well. Set as a property, it is allowed.
  { file: /[\\/]mermaid[\\/]dist[\\/]chunks[\\/]mermaid\.core[\\/][^\\/]+\.mjs$/, changes: [[/(\w+)\.setAttribute\("style", (\w+)\)/, '$1.style.cssText = $2', 'anywhere']] },
  {
    file: /[\\/]d3-selection[\\/]dist[\\/]d3-selection\.mjs$/,
    changes: [
      ['    this.setAttribute(name, value);', '    if (name === "style" && this.style) this.style.cssText = value;\n    else this.setAttribute(name, value);'],
      ['    else this.setAttribute(name, v);', '    else if (name === "style" && this.style) this.style.cssText = v;\n    else this.setAttribute(name, v);'],
    ],
  },
  // Zod tries out `new Function` when its first schema is made, and the policy refuses that. This is its own
  // switch for such a page. It has to be on before any schema is made, and files load in no set order.
  {
    file: /[\\/]zod[\\/]v4[\\/]core[\\/]core\.js$/,
    changes: [['_a.__zod_globalConfig = {}', '_a.__zod_globalConfig = { jitless: true }']],
  },
];

/** The text with every change made. A library that has moved on fails the build instead of losing its look. */
export function withoutStyleElements(path: string, text: string) {
  for (const [from, to, where] of CHANGES.find(({ file }) => file.test(path))?.changes ?? []) {
    const all = new RegExp(from instanceof RegExp ? from.source : RegExp.escape(from), 'gm');
    if (!where && text.match(all)?.length !== 1) {
      throw new Error(`The part of ${path} that the page's policy refuses has changed. Update bundled-styles.ts.`);
    }
    text = where ? text.replace(all, to) : text.replace(all, () => to);
  }
  return text;
}

export const bundledStyles: BunPlugin = {
  name: 'bundled-styles',
  setup(build) {
    build.onResolve({ filter: /^react-style-singleton$/ }, () => ({ path: PAGE_STYLE }));
    for (const { file } of CHANGES) {
      build.onLoad({ filter: file }, async ({ path }) => ({ contents: withoutStyleElements(path, await Bun.file(path).text()), loader: 'js' }));
    }
  },
};
