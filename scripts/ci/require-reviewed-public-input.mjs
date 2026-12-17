import { pathToFileURL } from 'node:url';
import { allowedNewBinding } from './strict-binding-allowance.mjs';

/**
 * Names among `names` whose build-environment value is not the plain text the
 * strict publisher admits for `worker`. A build given production variables runs
 * this before it compiles, so a wrong value fails there and not after upload.
 */
export function unreviewedPublicInputs(worker, names, env = process.env) {
  return names.filter(
    (name) =>
      !allowedNewBinding(worker, { name, type: 'plain_text', text: env[name] })
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [worker, ...names] = process.argv.slice(2);
  if (!worker || names.length === 0) {
    console.error(
      'Usage: require-reviewed-public-input.mjs <worker> <name> [name...]'
    );
    process.exit(2);
  }
  const unreviewed = unreviewedPublicInputs(worker, names);
  if (unreviewed.length > 0) {
    // Names only: a wrong value may be one that must not be logged.
    console.error(
      `::error::${unreviewed.join(', ')}: not the value reviewed for ${worker} in scripts/ci/strict-binding-allowance.mjs`
    );
    process.exit(1);
  }
}
