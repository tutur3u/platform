import { type Rules, readIgnore, says, SLOW, Steps } from './gitignore';
import { madeFolder } from './passed-over';

/** What the folders of a source say about the code in them. Folders are written as "a/b", and the source itself as ''. */
export interface CodePlaces {
  /** Folders that hold the files of a project. */
  projects: ReadonlySet<string>;
  /** The .gitignore of a folder, or null for one that is longer than the limits. */
  lists: ReadonlyMap<string, string | null>;
}
/** Files with code that stay out, and the outermost folders that hold them. A single file is only counted: its name may say what key it holds. */
export interface LeftCode { files: number; folders: string[] }
export interface OwnCode {
  paths: string[];
  /** Made by programs, not by a person. */
  made: LeftCode;
  /** Left out by a .gitignore. */
  ignored: LeftCode;
  /** Every .gitignore that was not followed, because that would have taken too long. */
  unfollowed: string[];
}
type Verdict = { left?: 'made' | 'ignored'; top: string; lists: readonly { base: string; rules: Rules }[] };

/** Comparisons between two pauses. They take a few thousandths of a second. */
const AT_ONCE = 300_000;
/** Folders in folders. Code that lies deeper is not looked at more closely. */
const DEEPEST = 64;
const above = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/**
 * Tells the code somebody keeps from what programs made or a project leaves out. Only code is judged like this: a document is
 * read whatever a .gitignore says. `keep` holds files that became a record before, so that those are kept up to date.
 *
 * A .gitignore comes from anybody. Everything else in Lumen goes on meanwhile, and what would take too long is not followed.
 */
export async function ownCode(paths: readonly string[], { projects, lists }: CodePlaces, signal?: AbortSignal, keep: ReadonlySet<string> = new Set()): Promise<OwnCode> {
  const unfollowed: string[] = [];
  const read = new Map<string, Rules>();
  if (paths.length) for (const [folder, text] of lists) {
    const rules = text === null ? null : readIgnore(text);
    if (rules) read.set(folder, rules); else unfollowed.push(folder);
  }
  const named = (folders: string[]) => folders.map((folder) => `${folder}${folder && '/'}.gitignore`).sort();
  try { return { ...await sort(read), unfollowed: named(unfollowed) }; } catch (error) {
    if (error !== SLOW) throw error;
    // Following only some of them would leave out other files at every look.
    return { ...await sort(new Map()), unfollowed: named([...unfollowed, ...read.keys()]) };
  }

  async function sort(followed: ReadonlyMap<string, Rules>) {
    const steps = new Steps();
    let looked = 0, paused = 0;
    const due = () => steps.taken + looked - paused >= AT_ONCE;
    const rest = async () => {
      paused = steps.taken + looked;
      await new Promise((go) => setTimeout(go, 0));
      signal?.throwIfAborted();
    };
    const from = (folder: string, outer: Verdict['lists']) => { const rules = followed.get(folder); return rules?.length ? [...outer, { base: folder, rules }] : outer; };
    const verdicts = new Map<string, Verdict>([['', { top: '', lists: from('', []) }]]);
    /** The last rule that speaks of it counts, and a list further in counts before one further out. */
    const ignored = async (path: string, folder: boolean, all: Verdict['lists']) => {
      for (let list = all.length - 1; list >= 0; list -= 1) {
        const { base, rules } = all[list]!;
        const names = (base ? path.slice(base.length + 1) : path).split('/');
        for (let at = rules.length - 1; at >= 0; at -= 1) {
          const said = says(rules[at]!, names, folder, steps);
          if (due()) await rest();
          if (said !== undefined) return said;
        }
      }
      return false;
    };
    const judge = async (folder: string, outer: Verdict): Promise<Verdict> => {
      if (madeFolder(folder.slice(folder.lastIndexOf('/') + 1), projects.has(above(folder)))) return { left: 'made', top: folder, lists: [] };
      if (await ignored(folder, true, outer.lists)) return { left: 'ignored', top: folder, lists: [] };
      return { top: '', lists: from(folder, outer.lists) };
    };
    const verdictOf = async (folder: string): Promise<Verdict | undefined> => {
      const way: string[] = [];
      let at = folder;
      for (; !verdicts.has(at); at = above(at)) {
        if (way.length > DEEPEST) return undefined;
        way.push(at);
        looked += at.length;
      }
      let verdict = verdicts.get(at)!;
      for (const next of way.reverse()) {
        if (!verdict.left) verdict = await judge(next, verdict);
        verdicts.set(next, verdict);
      }
      return verdict;
    };
    const own: string[] = [];
    const left = { made: { files: 0, folders: new Set<string>() }, ignored: { files: 0, folders: new Set<string>() } };
    for (const path of paths) {
      looked += 1;
      if (due()) await rest();
      const verdict = await verdictOf(above(path));
      const kind = verdict?.left ?? (verdict && await ignored(path, false, verdict.lists) ? 'ignored' as const : undefined);
      if (!kind || keep.has(path)) { own.push(path); continue; }
      left[kind].files += 1;
      if (verdict!.top) left[kind].folders.add(verdict!.top);
    }
    const told = ({ files, folders }: typeof left.made) => ({ files, folders: [...folders].sort() });
    return { paths: own, made: told(left.made), ignored: told(left.ignored) };
  }
}
