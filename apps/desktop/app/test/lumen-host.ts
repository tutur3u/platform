import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import type test from 'node:test';
import type { LumenHost, Question } from '../src/main/lumen/lumen.ts';
import { type FakeContents, own, seen, session } from './fake-electron.ts';
import { aFolder, aProgram } from './lumen-help.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
/** The sessions that Lumen's pages had. */
export const partitions: string[] = [];
session.fromPartition = (name) => {
  partitions.push(name);
  return own;
};
/** How often what a page left in memory was cleared. */
export const cleared = { count: 0 };
/** The choices that Lumen's page keeps in the browser. */
export const choices = {
  /** What was to be cleared, each time. */
  asked: [] as unknown[],
  saved: 0,
  work: async () => {},
};
Object.assign(own, {
  async clearStorageData(only?: object) {
    if (!only) {
      cleared.count += 1;
      return;
    }
    choices.asked.push([partitions.at(-1), only]);
    await choices.work();
  },
  flushStorageData() {
    choices.saved += 1;
  },
});
const { createLumen } = await import('../src/main/lumen/lumen.ts');
export const noWindows = { skip: process.platform === 'win32' };

/** What Lumen's page answers to the app's two questions. */
export const page = { typed: false, working: false as boolean | null };

export function aHost(t: test.TestContext, more: Partial<LumenHost> = {}) {
  const asked: Question[] = [];
  const links: string[] = [];
  const answer = { button: 0 };
  const folder = join(aFolder(t), 'Lumen');
  const checks = { count: 0, why: null as string | null };
  const lumen = createLumen({
    folder,
    engine: aProgram(t),
    language: 'en',
    keychain: false,
    async refused() {
      checks.count += 1;
      return checks.why;
    },
    openLink: (url) => links.push(url),
    async ask(question) {
      asked.push(question);
      return answer.button;
    },
    askNow(question) {
      asked.push(question);
      return answer.button;
    },
    changed() {
      // What this stand-in for a page of Electron lacks.
      const contents = seen.contents.at(-1);
      if (!contents) return;
      Object.assign(contents.navigationHistory, { clear() {} });
      Object.assign(contents, {
        executeJavaScript: async (code: string) =>
          code.includes('lumenOccupied') ? page.working : page.typed,
      });
    },
    ...more,
  });
  t.after(() => lumen.close());
  Object.assign(page, { typed: false, working: false });
  return { lumen, asked, links, answer, folder, checks };
}
export const contentsOf = () => seen.contents.at(-1) as FakeContents;
export const pidIn = (folder: string): number =>
  JSON.parse(readFileSync(join(folder, 'data/lumen.pid'), 'utf8')).pid;
type Answer = { cancel?: boolean; redirectURL?: string };
export const answerTo = (url: string, resourceType = 'xhr', method = 'GET') =>
  new Promise<Answer>((resolve) =>
    own.webRequest.ask?.({ url, resourceType, method }, resolve)
  );
export const cancelled = async (url: string, resourceType?: string) =>
  (await answerTo(url, resourceType)).cancel === true;

export const soon = (ms = 20) =>
  new Promise((resolve) => setTimeout(resolve, ms));
/** The button on a page of the app itself. */
export const again = () => {
  const contents = contentsOf();
  contents.ipc.emit('lumen:again', { senderFrame: contents.mainFrame });
};
export const becomes = async (lumen: { state: string }, state: string) => {
  while (lumen.state !== state) await soon();
};
