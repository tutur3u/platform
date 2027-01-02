// Prints the commit of the app and the commit of the engine for build.ps1, or
// the version of the engine.
import { versionOf } from '../../beta/identity.mjs';
import { engine, source } from '../../source.mjs';

if (![source, engine.commit].every((sha) => /^[a-f0-9]{40}$/u.test(sha ?? '')))
  throw new Error('The commits of the release are not named');
console.log(
  process.argv[2] === 'engine-version'
    ? versionOf('windows-x64')
    : `${source} ${engine.commit}`
);
