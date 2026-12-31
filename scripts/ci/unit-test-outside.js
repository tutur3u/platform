// Puts refuse-outside-connections.cjs into every Node process of a unit test
// run and reads the notes it leaves. Whoever starts tests must check the notes:
// a test that swallows a refused connection still passes.
const fs = require('node:fs');
const path = require('node:path');

const guard = path.join(__dirname, 'refuse-outside-connections.cjs');
const nodeOptions = `--require=${JSON.stringify(guard)}`;
const folder = path.resolve(__dirname, '../../.turbo/outside-connections');

// Removes the notes of an earlier run. The empty folder shows that they were
// checked for, so a missing one is an error and not a clean run.
function resetNotes() {
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
}

function readNotes() {
  const lines = fs
    .readdirSync(folder)
    .flatMap((file) =>
      fs.readFileSync(path.join(folder, file), 'utf8').trim().split('\n')
    );
  return [...new Set(lines)].map((line) => {
    const { host, test } = JSON.parse(line);
    return `Refused a connection to ${host} from ${test}`;
  });
}

module.exports = { nodeOptions, readNotes, resetNotes };
