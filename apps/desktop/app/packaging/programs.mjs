import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ENGINES = ['lumen', 'lumen.exe'];
/** Our own script, which ends the engine with the app. */
const OURS = 'guardian.cjs';
/** Packages that others ask for and `electron-builder.json` leaves out. */
export const LEFT_OUT = ['node-addon-api'];

const read = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** What a folder holds, by name. Nothing if there is no such folder. */
const inside = (folder) =>
  existsSync(folder)
    ? readdirSync(folder, { withFileTypes: true })
        .filter(({ name }) => name !== '.DS_Store')
        .sort((a, b) => (a.name < b.name ? -1 : 1))
    : [];

/**
 * Everything in the app that isn't in its pages: the packages it loads itself,
 * Lumen's engine, programs beside it, each in a folder of its own, and whole
 * apps in `helpers/`. Each has a line that stands in the list of licences, so
 * the packager can tell whether the list belongs to this app.
 */
export function programsIn(app) {
  const { dependencies = {} } = read(join(app, 'package.json'));
  const packages = Object.keys(dependencies).map((name) => {
    const path = join(app, 'node_modules', name);
    if (!existsSync(join(path, 'package.json')))
      throw new Error(`${name} is not installed. Run "bun install" first.`);
    const own = read(join(path, 'package.json'));
    const asked = { ...own.dependencies, ...own.optionalDependencies };
    const other = Object.keys(asked).find(
      (one) => !(one in dependencies) && !LEFT_OUT.includes(one)
    );
    if (other)
      throw new Error(
        `${name} brings ${other} along. Name it in package.json too, so its licence is listed.`
      );
    return { kind: 'package', path, line: `${own.name} ${own.version}` };
  });
  const engine = join(app, 'engine');
  const programs = inside(engine)
    .filter(({ name }) => name !== OURS)
    .map((item) => {
      const path = join(engine, item.name);
      if (item.isDirectory())
        return {
          kind: 'part',
          path: join(path, 'licenses'),
          line: `${item.name}, beside the engine`,
        };
      if (!ENGINES.includes(item.name))
        throw new Error(
          `${item.name} needs a folder of its own in engine/, with its licences in "licenses"`
        );
      const sum = createHash('sha256').update(readFileSync(path)).digest('hex');
      return {
        kind: 'engine',
        path,
        line: `Lumen’s engine, SHA-256 before signing ${sum}`,
      };
    });
  const helpers = inside(join(app, 'helpers')).map(({ name }) => {
    if (!name.endsWith('.app'))
      throw new Error(`Only whole apps belong in helpers/, not ${name}`);
    const path = join(app, 'helpers', name, 'Contents/Resources/licences');
    return { kind: 'part', path, line: `${name}, an app inside this one` };
  });
  return [...packages, ...programs, ...helpers];
}
