import { build } from '../../build-info';
import { standalone } from '../../standalone';

export type Channel = 'source' | 'release' | 'preview';
type Build = { number: number; commit: string } | null;

/** Where this copy of Lumen comes from, which also decides how it gets new versions. */
export const channelOf = (copy: { preview: boolean; standalone: boolean }): Channel =>
  copy.preview ? 'preview' : copy.standalone ? 'release' : 'source';
export const appChannel = () => channelOf({ preview: typeof window !== 'undefined' && 'nightly' in window, standalone });

/** What tells two builds of one version apart. A source checkout knows its commit only once it has looked for updates. */
export function buildName(made: Build, checkout?: string) {
  const commit = (made?.commit ?? checkout ?? '').match(/^[0-9a-f]{7,40}$/)?.[0].slice(0, 7);
  return made && commit ? `${made.number} (${commit})` : commit;
}
export const appBuild = (checkout?: string) => buildName(build, checkout);

/** The kind of system only. The browser's full description says more than a report needs. */
export const systemOf = (agent: string) => /windows/i.test(agent) ? 'Windows' : /mac os|macintosh/i.test(agent) ? 'macOS' : /linux|x11/i.test(agent) ? 'Linux' : undefined;

/** Version details to paste into a message: one line each, and nothing about the person or their files. */
export const infoText = (rows: readonly (readonly [label: string, value: string | undefined])[]) =>
  ['Lumen', ...rows.flatMap(([label, value]) => value ? [`${label}: ${value}`] : [])].join('\n');
