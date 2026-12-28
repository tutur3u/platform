import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import type { Program } from '../../packaging/programs.mjs';

/** Licences that allow handing out the app as it is, once their notices come with it. */
const ALLOWED = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  '0BSD',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'Unlicense',
  'Zlib',
  'CC0-1.0',
  'OFL-1.1',
]);

/** What a package fails to say in its package.json. Read by hand from its licence file or its readme. */
const STATED: Record<string, string> = { khroma: 'MIT', chainsaw: 'MIT' };

/** Texts in `licences` for packages that name a licence and come without its text, or leave out a part of it. */
const TEXTS: Record<string, string> = {
  '@tuturuuu/ui': 'tuturuuu.txt',
  '@tuturuuu/icons': 'tuturuuu.txt',
  '@tuturuuu/utils': 'tuturuuu.txt',
  '@ai-sdk/provider-utils': 'vercel-ai.txt',
  '@workflow/serde': 'vercel-workflow.md',
  '@cfworker/json-schema': 'cfworker.txt',
  binary: 'substack.txt',
  chainsaw: 'substack.txt',
  fastdom: 'fastdom.txt',
  isarray: 'isarray.txt',
  saxes: 'saxes.txt',
  '@excalidraw/excalidraw': 'excalidraw.txt',
  '@univerjs/protocol': 'univer.txt',
  'franc-min': 'franc.txt',
  'ot-json1': 'ot-json1.txt',
  'ot-text-unicode': 'ot-text-unicode.txt',
  unicount: 'unicount.txt',
  // Older releases, which the canvas uses. The newer ones bring their text.
  ...Object.fromEntries(
    [
      'primitive',
      'react-arrow',
      'react-collection',
      'react-compose-refs',
      'react-context',
      'react-direction',
      'react-dismissable-layer',
      'react-focus-guards',
      'react-focus-scope',
      'react-id',
      'react-popover',
      'react-popper',
      'react-portal',
      'react-presence',
      'react-primitive',
      'react-roving-focus',
      'react-slot',
      'react-tabs',
      'react-use-callback-ref',
      'react-use-controllable-state',
      'react-use-escape-keydown',
      'react-use-layout-effect',
      'react-use-size',
    ].map((name) => [`@radix-ui/${name}`, 'radix.txt'])
  ),
};
/** Its licence file only names a file in the project's own repository. */
const POINTS = new Set(['@workflow/serde']);
/** Texts of code from other projects that these packages contain and do not bring the licence of. */
const MORE: Record<string, string> = {
  'rrule-temporal': 'rrule-temporal.md',
  cytoscape: 'cytoscape.md',
  'd3-array': 'd3-array.md',
  'fast-json-patch': 'fast-json-patch.md',
  pako: 'pako.md',
  '@cfworker/json-schema': 'cfworker-parts.md',
  '@excalidraw/excalidraw': 'excalidraw-fonts.md',
  'better-sqlite3-multiple-ciphers': 'sqlite3mc.txt',
};

/** What is part of the app's pages without being a package. */
const OTHERS: { name: string; licence: string; file: string }[] = [
  {
    name: 'Logos of OpenAI, Anthropic, Google, Gemini, Meta, Mistral, Nvidia, Alibaba and Ai2 from @lobehub/icons-static-svg 1.107.0',
    licence: 'MIT',
    file: 'lobehub-icons.txt',
  },
];

interface Notice {
  name: string;
  licence: string;
  text: string;
}

const FILE =
  /^(?:licen[cs]e|copying|(?:copyright)?notice|copyright|third[-_]?party)/i;
const NOT_A_TEXT = /\.(?:[cm]?[jt]sx?|json|map)$/i;
const kept = join(import.meta.dir, 'licences');

/** The folder of the package a bundled file belongs to. */
export const packageOf = (path: string) =>
  /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(path)?.[1];

/** Whether a licence, or one side of a choice, is allowed. Where a choice includes an allowed one, the app takes that. */
export function allowed(licence: string): boolean {
  const text = licence.trim().replace(/^\((.*)\)$/, '$1');
  if (/[()]/.test(text)) return false;
  return text
    .split(/ OR /)
    .some((choice) =>
      choice.split(/ AND /).every((one) => ALLOWED.has(one.trim()))
    );
}

/** Follows `@import` and `@plugin`, because Tailwind reads those itself and the bundler never sees them. */
function styles(file: string, found = new Set<string>()) {
  if (found.has(file)) return found;
  found.add(file);
  if (!file.endsWith('.css')) return found;
  for (const [, target] of readFileSync(file, 'utf8').matchAll(
    /@(?:import|plugin)\s+["']([^"']+)["']/g
  )) {
    if (target!.startsWith('.')) styles(resolve(dirname(file), target!), found);
    else {
      const name = /^(?:@[^/]+\/)?[^/]+/.exec(target!)![0];
      let folder = dirname(file);
      while (!existsSync(join(folder, 'node_modules', name, 'package.json'))) {
        if (folder === dirname(folder))
          throw new Error(`${file} asks for ${target}, which is not installed`);
        folder = dirname(folder);
      }
      const at = join(folder, 'node_modules', name);
      const { exports: open, style } = JSON.parse(
        readFileSync(join(at, 'package.json'), 'utf8')
      );
      const listed = open?.[`.${target!.slice(name.length)}`];
      const path = [
        target!.slice(name.length + 1),
        typeof listed === 'string' ? listed : listed?.style,
        style,
      ].find((one) => one?.endsWith('.css') && existsSync(join(at, one)));
      styles(join(at, path ?? 'package.json'), found);
    }
  }
  return found;
}

function texts(folder: string) {
  const found: string[] = [];
  const look = (at: string) => {
    for (const item of readdirSync(at, { withFileTypes: true })) {
      if (item.isDirectory()) {
        if (item.name !== 'node_modules') look(join(at, item.name));
      } else if (FILE.test(item.name) && !NOT_A_TEXT.test(item.name))
        found.push(relative(folder, join(at, item.name)));
    }
  };
  look(folder);
  return found.sort();
}

/** The notices of one package. Throws when it states no licence, one that is not allowed, or gives no text. */
export function noticesOf(folder: string): Notice[] {
  const {
    name,
    version,
    license,
    licenses,
    private: ours,
  } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
  // The stand-ins in vendor/ are our own.
  if (ours && name.startsWith('lumen-')) return [];
  const licence =
    STATED[name] ??
    (typeof license === 'string'
      ? license
      : (license?.type ??
        licenses?.map((one: { type?: string }) => one.type).join(' OR ')));
  if (!licence) throw new Error(`${name} ${version} states no licence`);
  if (!allowed(licence))
    throw new Error(
      `${name} ${version} has the licence ${licence}, which is not on the list in release/notices.ts`
    );
  // Where the app takes one of two licences, the text of the other one is left out.
  const files = texts(folder).filter(
    (file) => !/licen[cs]e-(?:mpl|gpl)/i.test(file)
  );
  // What lies deeper belongs to something the package contains, which may have another licence.
  const read = (path: string, part = ''): Notice => ({
    name: `${name} ${version}${part}`,
    licence: part ? 'as stated below' : licence,
    text: readFileSync(path, 'utf8'),
  });
  const notices = files.map((file) =>
    read(
      join(folder, file),
      /[\\/]/.test(file) ? ` (${file.replaceAll('\\', '/')})` : ''
    )
  );
  if (
    POINTS.has(name) ||
    !files.some(
      (file) => !/[\\/]/.test(file) && /^(?:licen[cs]e|copying)/i.test(file)
    )
  ) {
    if (!TEXTS[name])
      throw new Error(
        `${name} ${version} comes without the text of its licence. Add it to release/licences`
      );
    notices.unshift(read(join(kept, TEXTS[name])));
  }
  if (MORE[name])
    notices.push(read(join(kept, MORE[name]), ' (parts of other projects)'));
  return notices;
}

/** Lumen's program holds its own list as plain text, written when it was built. What follows its introduction. */
export function engineNotices(program: Buffer): string {
  const title = 'Open-source notices for Lumen ';
  const at = program.indexOf(title);
  const end = program.indexOf(0, at);
  if (at < 0 || end < 0 || program.includes(title, at + 1))
    throw new Error('The licences in Lumen’s engine cannot be read');
  const text = program.toString('utf8', at, end);
  const first = text.indexOf(line);
  if (first < 0) throw new Error('The licences in Lumen’s engine are empty');
  return text.slice(first);
}

/** The texts that another program in the app brings along, in the folder `path`. */
export function partNotices({
  path,
  line,
}: Pick<Program, 'path' | 'line'>): Notice[] {
  const [part] = line.split(', ');
  const files = existsSync(path) ? filesIn(path) : [];
  if (!files.length)
    throw new Error(
      `${part} comes without its licences. Put them into ${path}`
    );
  return files.map((file) => {
    const text = readFileSync(join(path, file), 'utf8');
    if (!text.trim()) throw new Error(`An empty licence of ${part}: ${file}`);
    return {
      name: `${part}: ${file.replaceAll('\\', '/')}`,
      licence: 'as stated below',
      text,
    };
  });
}

const filesIn = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true })
    .flatMap((item) =>
      item.isDirectory()
        ? filesIn(join(folder, item.name)).map((name) => join(item.name, name))
        : [item.name]
    )
    .sort();

const line = '='.repeat(78);
const plain = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim();

const write = (all: Map<string, Notice[]>) =>
  [...all]
    .map(
      ([text, from]) =>
        `${line}\n${[...new Set(from.map(({ name, licence }) => `${name} (${licence.replace(/^\((.*)\)$/, '$1')})`))].join('\n')}\n${line}\n\n${text}\n`
    )
    .join('\n');

/** The same text once, under all the names it belongs to. */
function together(notices: Notice[]) {
  const all = new Map<string, Notice[]>();
  for (const notice of notices) {
    const text = plain(notice.text);
    all.set(text, [...(all.get(text) ?? []), notice]);
  }
  return all;
}

/**
 * One text for the whole app: every package among the bundled `files` and those the stylesheet at `style` draws in,
 * and all `programs` outside its pages. `packaging/pages-there.mjs` packs no app with a program that is not named here.
 */
export function notices({
  files,
  style,
  programs,
}: {
  files: Iterable<string>;
  style: string;
  programs: readonly Program[];
}): string {
  const paths = (kind: 'package' | 'engine') =>
    programs.filter((one) => one.kind === kind).map(({ path }) => path);
  const folders = new Set([
    ...[...files, ...styles(resolve(style))].flatMap(
      (file) => packageOf(resolve(file)) ?? []
    ),
    ...paths('package'),
  ]);
  const problems: string[] = [];
  const found = OTHERS.map(({ name, licence, file }): Notice => ({
    name,
    licence,
    text: readFileSync(join(kept, file), 'utf8'),
  }));
  const tried = (read: () => Notice[]) => {
    try {
      found.push(...read());
    } catch (error) {
      problems.push((error as Error).message);
    }
  };
  for (const folder of [...folders].sort()) tried(() => noticesOf(folder));
  for (const one of programs)
    if (one.kind === 'part') tried(() => partNotices(one));
  const [engine] = paths('engine');
  if (problems.length)
    throw new Error(
      `The notices cannot be written:\n${[...new Set(problems)].join('\n')}`
    );
  return `Open-source licences in Tuturuuu

Tuturuuu contains work by many people. Thank you to all of them.
Each licence below follows the names of what it covers.

The app is built on Electron and Chromium. Their licences come with it as files of their own:
LICENSE.electron.txt and LICENSES.chromium.html. On a Mac they are in the app’s folder Contents/Resources.

Programs in this app:
${programs.map((one) => one.line).join('\n') || 'none'}

${write(together(found))}${
    engine
      ? `
${line}
Lumen’s engine, which answers in the app. What follows is its own list.
${line}

${engineNotices(readFileSync(engine))}`
      : ''
  }`;
}
