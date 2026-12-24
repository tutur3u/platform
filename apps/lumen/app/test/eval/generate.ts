import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type Doc, documents, ledger } from './documents';
import { type Question, questions } from './questions';
import { hasHeld, NO_HELD, type SetName } from './sets';
import { buildWorld } from './world';

export interface DataSet { set: SetName; docs: Doc[]; questions: Question[] }

/** The same set gives the same bytes every time. The answer key is never written next to the files. */
export function dataSet(set: SetName): DataSet {
  const world = buildWorld(set);
  const code = () => `${world.rng.pick(['KP', 'RT', 'LV', 'ZN'])}-${world.rng.int(2_000, 9_899)}`;
  const codes = { en: code(), vi: code() };
  const book = ledger(world);
  const docs = documents(world, book, {
    en: `When the alarm sounds, walk to the assembly point, code ${codes.en}, and wait to be counted.`,
    vi: `Khi có chuông báo động, hãy đi bộ tới điểm tập kết, mã ${codes.vi}, và chờ điểm danh.`,
  });
  return { set, docs, questions: questions(world, book.insurance, codes) };
}

export function writeSet(data: Pick<DataSet, 'docs'>, folder: string) {
  for (const doc of data.docs) {
    const path = join(folder, doc.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, doc.text);
  }
}

if (import.meta.main) {
  const [set, folder] = process.argv.slice(2);
  if ((set !== 'work' && set !== 'held') || !folder) {
    console.error('Usage: bun test/eval/generate.ts <work|held> <folder>');
    process.exit(2);
  }
  if (set === 'held' && !hasHeld) {
    console.error(NO_HELD);
    process.exit(1);
  }
  const data = dataSet(set);
  writeSet(data, folder);
  console.log(`${data.docs.length} files, ${data.docs.reduce((sum, doc) => sum + doc.text.length, 0)} characters, ${data.questions.length} questions`);
}
