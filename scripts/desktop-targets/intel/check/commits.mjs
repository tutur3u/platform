// Prints the commit of the app and the commit of the engine for build.sh.
import { engine, source } from '../../source.mjs';

if (![source, engine.commit].every((sha) => /^[a-f0-9]{40}$/u.test(sha ?? '')))
  throw new Error('The commits of the release are not named');
console.log(source, engine.commit);
