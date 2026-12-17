// A passing Turbo type-check of one workspace, for tests that replace spawn.

const fs = require('node:fs');
const path = require('node:path');

function passingTurbo(root, args, directory) {
  const task = { task: 'type-check', directory };
  if (args.includes('--dry=json'))
    return { status: 0, stdout: JSON.stringify({ tasks: [task] }) };
  const summary = path.join(root, 'turbo-summary.json');
  fs.writeFileSync(
    summary,
    JSON.stringify({ tasks: [{ ...task, execution: { exitCode: 0 } }] })
  );
  return { status: 0, stdout: `Summary:    ${summary}` };
}

module.exports = { passingTurbo };
