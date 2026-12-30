const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '../../.github/actions');
// GitHub refuses to load a composite action that names one of these contexts,
// and a caller with continue-on-error then stays green while doing nothing.
const forbidden = (source) =>
  [...source.matchAll(/\$\{\{([\s\S]*?)\}\}/g)]
    .map(([, expression]) => expression.replaceAll(/'(?:[^']|'')*'/g, "''"))
    .filter((expression) =>
      /(?<![\w.-])(?:vars|secrets|needs)\s*[.[]/.test(expression)
    );

test('composite actions read no context that only workflows have', () => {
  assert.equal(forbidden('${{ inputs.a || vars.KEY }}').length, 1);
  assert.equal(forbidden("${{ secrets['KEY'] }}").length, 1);
  assert.equal(forbidden("${{ inputs.vars.x == 'vars.KEY' }}").length, 0);
  const files = fs
    .readdirSync(root, { recursive: true })
    .filter((file) => /(?:^|\/)action\.ya?ml$/.test(file));
  assert.ok(files.length > 5);
  for (const file of files)
    assert.deepEqual(
      forbidden(fs.readFileSync(path.join(root, file), 'utf8')),
      [],
      file
    );
});
