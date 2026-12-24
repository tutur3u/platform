import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

/** Licences that allow handing out Lumen as it is, once their notices come with it. */
const ALLOWED = new Set(['MIT', 'MIT-0', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'BlueOak-1.0.0', 'Unlicense', 'Zlib', 'CC0-1.0', 'OFL-1.1']);

/** What a package fails to say in its package.json. Read by hand from its licence file or its readme. */
const STATED: Record<string, string> = { khroma: 'MIT', chainsaw: 'MIT' };

/** Texts in `licences` for packages that name a licence and come without its text, or leave out a part of it. */
const TEXTS: Record<string, string> = {
  '@tuturuuu/ui': 'tuturuuu.txt', '@tuturuuu/icons': 'tuturuuu.txt', '@tuturuuu/utils': 'tuturuuu.txt',
  '@ai-sdk/provider-utils': 'vercel-ai.txt', '@workflow/serde': 'vercel-workflow.md', '@cfworker/json-schema': 'cfworker.txt',
  binary: 'substack.txt', chainsaw: 'substack.txt', fastdom: 'fastdom.txt', isarray: 'isarray.txt', saxes: 'saxes.txt',
};
/** Its licence file only names a file in the project's own repository. */
const POINTS = new Set(['@workflow/serde']);
/** Texts of code from other projects that these packages contain and do not bring the licence of. */
const MORE: Record<string, string> = {
  'rrule-temporal': 'rrule-temporal.md', cytoscape: 'cytoscape.md', 'd3-array': 'd3-array.md', 'fast-json-patch': 'fast-json-patch.md', pako: 'pako.md', '@cfworker/json-schema': 'cfworker-parts.md',
};

/** What is part of Lumen without being a package. */
const OTHERS: { name: string; licence: string; file: string }[] = [
  { name: `Bun ${Bun.version}, which runs Lumen`, licence: 'MIT, with parts under other licences', file: 'bun.md' },
  { name: 'Bun itself', licence: 'MIT', file: 'bun-mit.txt' },
  { name: 'JavaScriptCore and WebKit, in Bun', licence: 'LGPL-2.0', file: 'lgpl-2.0.txt' },
  { name: 'TinyCC, in Bun', licence: 'LGPL-2.1', file: 'lgpl-2.1.txt' },
  { name: 'Logos of OpenAI, Anthropic, Google, Gemini, Meta, Mistral, Nvidia, Alibaba and Ai2 from @lobehub/icons-static-svg 1.107.0', licence: 'MIT', file: 'lobehub-icons.txt' },
];

/** What is inside the Bun that runs Lumen, with the texts from the sources its build names. Bun's own file only links to most of them. */
interface InBun {
  bun: string;
  /** These state a licence, but neither the package nor its project has the text. */
  withoutText: { name: string; licence: string; from: string }[];
  parts: { name: string; licence: string; from: string; note?: string; texts: number[] }[];
  texts: string[];
}

interface Notice { name: string; licence: string; text: string }

const FILE = /^(?:licen[cs]e|copying|(?:copyright)?notice|copyright|third[-_]?party)/i;
const NOT_A_TEXT = /\.(?:[cm]?[jt]sx?|json|map)$/i;
const kept = join(import.meta.dir, 'licences');

/** The folder of the package a bundled file belongs to. */
export const packageOf = (path: string) => /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(path)?.[1];

/** Whether a licence, or one side of a choice, is allowed. Where a choice includes an allowed one, Lumen takes that. */
export function allowed(licence: string): boolean {
  const text = licence.trim().replace(/^\((.*)\)$/, '$1');
  if (/[()]/.test(text)) return false;
  return text.split(/ OR /).some((choice) => choice.split(/ AND /).every((one) => ALLOWED.has(one.trim())));
}

/** Follows `@import` and `@plugin`, because Tailwind reads those itself and the bundler never sees them. */
function styles(file: string, found = new Set<string>()) {
  if (found.has(file)) return found;
  found.add(file);
  if (!file.endsWith('.css')) return found;
  for (const [, target] of readFileSync(file, 'utf8').matchAll(/@(?:import|plugin)\s+["']([^"']+)["']/g)) {
    if (target!.startsWith('.')) styles(resolve(dirname(file), target!), found);
    else {
      const name = /^(?:@[^/]+\/)?[^/]+/.exec(target!)![0];
      let folder = dirname(file);
      while (!existsSync(join(folder, 'node_modules', name, 'package.json'))) {
        if (folder === dirname(folder)) throw new Error(`${file} asks for ${target}, which is not installed`);
        folder = dirname(folder);
      }
      const at = join(folder, 'node_modules', name);
      const { exports: open, style } = JSON.parse(readFileSync(join(at, 'package.json'), 'utf8'));
      const listed = open?.[`.${target!.slice(name.length)}`];
      const path = [target!.slice(name.length + 1), typeof listed === 'string' ? listed : listed?.style, style].find((one) => one?.endsWith('.css') && existsSync(join(at, one)));
      styles(join(at, path ?? 'package.json'), found);
    }
  }
  return found;
}

function texts(folder: string) {
  const found: string[] = [];
  const look = (at: string) => {
    for (const item of readdirSync(at, { withFileTypes: true })) {
      if (item.isDirectory()) { if (item.name !== 'node_modules') look(join(at, item.name)); }
      else if (FILE.test(item.name) && !NOT_A_TEXT.test(item.name)) found.push(relative(folder, join(at, item.name)));
    }
  };
  look(folder);
  return found.sort();
}

/** The notices of one package. Throws when it states no licence, one that is not allowed, or gives no text. */
export function noticesOf(folder: string): Notice[] {
  const { name, version, license, licenses, private: ours } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
  // The stand-ins in vendor/ are part of Lumen.
  if (ours && name.startsWith('lumen-')) return [];
  const licence = STATED[name] ?? (typeof license === 'string' ? license : license?.type ?? licenses?.map((one: { type?: string }) => one.type).join(' OR '));
  if (!licence) throw new Error(`${name} ${version} states no licence`);
  if (!allowed(licence)) throw new Error(`${name} ${version} has the licence ${licence}, which is not on the list in release/notices.ts`);
  // Where Lumen takes one of two licences, the text of the other one is left out.
  const files = texts(folder).filter((file) => !/licen[cs]e-(?:mpl|gpl)/i.test(file));
  // What lies deeper belongs to something the package contains, which may have another licence.
  const read = (path: string, part = ''): Notice => ({ name: `${name} ${version}${part}`, licence: part ? 'as stated below' : licence, text: readFileSync(path, 'utf8') });
  const notices = files.map((file) => read(join(folder, file), /[\\/]/.test(file) ? ` (${file.replaceAll('\\', '/')})` : ''));
  if (POINTS.has(name) || !files.some((file) => !/[\\/]/.test(file) && /^(?:licen[cs]e|copying)/i.test(file))) {
    if (!TEXTS[name]) throw new Error(`${name} ${version} comes without the text of its licence. Add it to release/licences`);
    notices.unshift(read(join(kept, TEXTS[name])));
  }
  if (MORE[name]) notices.push(read(join(kept, MORE[name]), ' (parts of other projects)'));
  return notices;
}

/** Throws for another Bun, because the list belongs to one version. */
export function inBun(version: string, list = JSON.parse(readFileSync(join(kept, 'bun-libraries.json'), 'utf8')) as InBun): Notice[] {
  if (list.bun !== version) throw new Error(`release/licences/bun-libraries.json is for Bun ${list.bun}, and this is ${version}. release/README.md says how to renew it`);
  const bare = list.withoutText.map(({ name, licence, from }) => `${name} (${licence}), ${from}`).join('\n');
  return [
    ...list.parts.flatMap(({ name, licence, note, texts }) => texts.map((at) => ({ name: `${name}, in Bun`, licence: note ? `${licence}. ${note}` : licence, text: list.texts[at]! }))),
    ...(bare ? [{ name: 'Other work in Bun', licence: 'named by its authors without a text', text: bare }] : []),
  ];
}

const line = '='.repeat(78);
const plain = (text: string) => text.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim();

/** One text with the notices of every package among the bundled `files`, and of what the stylesheet at `style` draws in. */
export function notices(version: string, files: Iterable<string>, style: string): string {
  const folders = new Set([...files, ...styles(resolve(style))].flatMap((file) => packageOf(resolve(file)) ?? []));
  const problems: string[] = [];
  const all = new Map<string, Notice[]>();
  const keep = (notice: Notice) => {
    const text = plain(notice.text);
    all.set(text, [...all.get(text) ?? [], notice]);
  };
  for (const { name, licence, file } of OTHERS) keep({ name, licence, text: readFileSync(join(kept, file), 'utf8') });
  inBun(Bun.version).forEach(keep);
  let count = 0;
  for (const folder of [...folders].sort()) {
    try {
      const found = noticesOf(folder);
      if (found.length) count += 1;
      found.forEach(keep);
    } catch (error) {
      problems.push((error as Error).message);
    }
  }
  if (problems.length) throw new Error(`The notices cannot be written:\n${[...new Set(problems)].join('\n')}`);
  const parts = [...all].map(([text, from]) => `${line}\n${[...new Set(from.map(({ name, licence }) => `${name} (${licence.replace(/^\((.*)\)$/, '$1')})`))].join('\n')}\n${line}\n\n${text}\n`);
  return `Open-source notices for Lumen ${version}

Lumen contains ${count} packages and other work by many people. Each licence below follows the names of what it covers.
The Mac app also contains Electron and Chromium. Their licences are in Lumen.app/Contents/Resources:
LICENSE.electron.txt and LICENSES.chromium.html.

${parts.join('\n')}`;
}
