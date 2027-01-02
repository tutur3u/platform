// A pull request that changes the Mac app either brings a new entry for "What's
// new", or says in its description why people won't notice it. Nobody but the
// author can tell which one is right, so this only asks for the decision.
//
// The description is text of a stranger. It is read over the API, never reaches a
// shell and is never printed.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const APP = 'apps/desktop/app/';
const NEWS = `${APP}src/shared/news`;
/** GitHub lists no more files than this, so then some may be missing. */
const MOST_FILES = 3000;

/** Whether this file ends up in the app, as more than a type. */
export function isInApp(path) {
  if (!path.startsWith(APP) || path.startsWith(`${NEWS}/`)) return false;
  const inside = path.slice(APP.length);
  if (!/^(?:assets|src|pages)\//.test(inside)) return false;
  if (/(?:^|\/)(?:tests?|__tests__|fixtures)\//.test(inside)) return false;
  if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(inside)) return false;
  return !/(?:\.d\.[cm]?ts|(?:^|[/-])types\.ts)$/.test(inside);
}

/** The reason in a line such as `No news: only the tests are faster`, or null. */
export function reasonIn(description) {
  // A hint in the template isn't an answer.
  const text = String(description ?? '').replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  const said = /^[ \t>*_-]*No news:[*_]*[ \t]*(.*)$/im.exec(text)?.[1].trim();
  return said && /\p{L}{2}/u.test(said) && !/^<[^>]*>$/.test(said)
    ? said
    : null;
}

export const entriesIn = (sources) =>
  new Set(
    sources.flatMap((source) =>
      [...source.matchAll(/^\s+id: '([a-z0-9-]+)',$/gm)].map(([, id]) => id)
    )
  );

const HELP = `This pull request changes the Mac app, so it needs one of these two:

1. People can notice it: add an entry to ${NEWS}/changes.ts,
   with a new id and one short sentence each in English and Vietnamese.
   If that file has 700 lines, first move its last entry to earlier.ts, and the
   last one there to oldest.ts.
2. Nobody can notice it: put this line into the description of the pull request,
   with your reason, and then run this job again:
   No news: <reason>`;

async function read(ask, path, raw = false) {
  for (let tries = 1; ; tries += 1) {
    const answer = await ask(path, raw).catch(() => null);
    if (answer?.ok) return raw ? answer.text() : answer.json();
    if (tries === 3)
      throw new Error(`GitHub didn't answer: ${answer?.status ?? 'offline'}`);
    await new Promise((go) => setTimeout(go, tries * 500));
  }
}

/** Null: all is well. Otherwise what the author has to do. */
export async function check(ask, number) {
  const files = [];
  for (let page = 1; files.length < MOST_FILES; page += 1) {
    const some = await read(
      ask,
      `pulls/${number}/files?per_page=100&page=${page}`
    );
    files.push(...some);
    if (some.length < 100) break;
  }
  const paths = files.flatMap((file) =>
    file.previous_filename
      ? [file.filename, file.previous_filename]
      : [file.filename]
  );
  if (files.length < MOST_FILES && !paths.some(isInApp)) return null;

  const pull = await read(ask, `pulls/${number}`);
  if (reasonIn(pull.body)) return null;

  const entriesAt = async (commit) => {
    const folder = await read(ask, `contents/${NEWS}?ref=${commit}`);
    const sources = folder.filter(({ name }) => name.endsWith('.ts'));
    return entriesIn(
      await Promise.all(
        sources.map(({ name }) =>
          read(ask, `contents/${NEWS}/${name}?ref=${commit}`, true)
        )
      )
    );
  };
  // An entry that only moved to another file is not a new one.
  const [before, after] = await Promise.all(
    [pull.base.sha, pull.head.sha].map(entriesAt)
  );
  return [...after].some((id) => !before.has(id)) ? null : HELP;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { GH_TOKEN, GITHUB_API_URL, GITHUB_REPOSITORY, PR } = process.env;
  if (!/^[1-9]\d*$/.test(PR ?? '')) throw new Error('PR is not a number');
  const ask = (path, raw) =>
    fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/${path}`, {
      headers: {
        accept: `application/vnd.github.${raw ? 'raw' : 'json'}+json`,
        authorization: `Bearer ${GH_TOKEN}`,
        'x-github-api-version': '2022-11-28',
      },
      signal: AbortSignal.timeout(15_000),
    });
  const help = await check(ask, PR);
  if (help) {
    console.error(help);
    console.error(
      `::error title=What's new::${help.replaceAll('%', '%25').replaceAll('\n', '%0A')}`
    );
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `\`\`\`text\n${help}\n\`\`\`\n`
      );
    process.exitCode = 1;
  } else console.log('The decision about "What\'s new" is there.');
}
