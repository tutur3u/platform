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

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.env.GITHUB_ACTIONS !== 'true')
    throw new Error('This changes source files; it runs only on GitHub.');
  for (const file of new Set(PROTECTION.map(([name]) => name)))
    writeFileSync(file, withoutProtection(file, readFileSync(file, 'utf8')));
  console.log('The protection is removed. This run must fail.');
}
