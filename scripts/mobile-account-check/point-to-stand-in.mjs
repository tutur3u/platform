#!/usr/bin/env node
/**
 * Lets the store's sign-in screens talk to the stand-in server, in a throwaway
 * checkout. These two lines are all that differs in the app's code; the server
 * addresses are build settings.
 */
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const SERVER = 'http://localhost:8787';
export const REPLACED = [
  {
    file: 'src/config/env.ts',
    from: "const isHttps = (url: string) => url.startsWith('https://');",
    to: `const isHttps = (url: string) => url === '${SERVER}';`,
    what: 'A release build accepts the stand-in address instead of https only',
  },
  {
    file: 'src/auth/turnstile-page.ts',
    from: "const SCRIPT_HOST = 'https://challenges.cloudflare.com';",
    to: `const SCRIPT_HOST = '${SERVER}';`,
    what: "The security check page loads the stand-in's script, which approves at once",
  },
];

export function pointToStandIn({ from, to, file }, source) {
  if (source.split(from).length !== 2)
    throw new Error(`Review ${file} before pointing it to the stand-in`);
  return source.replace(from, to);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.env.GITHUB_ACTIONS !== 'true')
    throw new Error('This changes source files; it runs only on GitHub.');
  const lines = ['### Replaced in this copy of the app', ''];
  for (const change of REPLACED) {
    writeFileSync(
      change.file,
      pointToStandIn(change, readFileSync(change.file, 'utf8'))
    );
    lines.push(`- \`${change.file}\`: ${change.what}`);
  }
  lines.push(
    `- Build settings: all server addresses are \`${SERVER}\`, both public keys are placeholders`,
    '- Android only: plain `http` is allowed',
    ''
  );
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
}
