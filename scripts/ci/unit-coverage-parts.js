const { createHash } = require('node:crypto');
const fs = require('node:fs');

// Keep a separate inventory per runner. Missing artifacts and overwrites must
// fail before Codecov sees a partial upload.
const index = process.env.SHARD;
if (!/^[0-5]$/.test(index)) throw new Error('Invalid unit shard');
const reports = new Map();
for (const file of fs.globSync(
  '{apps,packages}/*/coverage/**/{coverage-final.json,lcov.info,clover.xml}'
)) {
  const bytes = fs.readFileSync(file);
  if (!bytes.length) throw new Error(`Empty coverage: ${file}`);
  reports.set(file, createHash('sha256').update(bytes).digest('hex'));
}
for (const dir of [
  'apps/web',
  'packages/meet-core',
  'packages/ui',
  'packages/tasks-ui',
]) {
  const file = `${dir}/coverage/shard-${Number(index) + 1}/coverage-final.json`;
  if (!reports.has(file)) throw new Error(`Missing coverage: ${file}`);
}
fs.mkdirSync('coverage-parts', { recursive: true });
fs.writeFileSync(`coverage-parts/${index}.txt`, JSON.stringify([...reports]));
fs.appendFileSync(process.env.GITHUB_OUTPUT, `shard${index}=passed\n`);
