#!/usr/bin/env node
/**
 * Takes the app's cache and redirect protection out of a throwaway checkout,
 * so that a run can show that the request check notices.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const PROTECTION = [
  [
    'src/data/request.ts',
    "  headers.set('Cache-Control', 'no-cache, no-store');\n",
    '',
  ],
  ['src/data/request.ts', "redirect: 'error'", "redirect: 'follow'"],
  ['app.config.ts', "    './plugins/with-uncached-requests.js',\n", ''],
  ['app.config.ts', "    './plugins/with-requests-sent-once.js',\n", ''],
];

export function withoutProtection(file, source) {
  let result = source;
  for (const [name, protection, replacement] of PROTECTION) {
    if (name !== file) continue;
    if (result.split(protection).length !== 2)
      throw new Error(`${file} no longer protects requests as expected`);
    result = result.replace(protection, replacement);
  }
  return result;
}

/**
 * What is missing from the sources that `read` returns: nothing, or all of it.
 * A part of it would be a check that nobody described.
 */
export function removedProtection(read) {
  const missing = PROTECTION.filter(
    ([file, protection]) => !read(file).includes(protection)
  );
  if (missing.length > 0 && missing.length < PROTECTION.length)
    throw new Error('Only a part of the protection is there');
  return missing.map(([file, protection]) => `${file}: ${protection.trim()}`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.env.GITHUB_ACTIONS !== 'true')
    throw new Error('This changes source files; it runs only on GitHub.');
  for (const file of new Set(PROTECTION.map(([name]) => name)))
    writeFileSync(file, withoutProtection(file, readFileSync(file, 'utf8')));
  for (const line of removedProtection((file) => readFileSync(file, 'utf8')))
    console.log(`Removed: ${line}`);
  console.log('The protection is removed. This run must fail.');
}
