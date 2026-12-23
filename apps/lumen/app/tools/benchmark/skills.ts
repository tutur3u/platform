import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { privateText } from '../../src/benchmark/check';
import { REPOSITORY, Refused } from './private-files';
import type { Skill } from './prompt';

/** The only place skills are read from. What is in it is public, so a test can never send a file of someone's own. */
export const SKILLS = join(REPOSITORY, 'tools/benchmark/skills');

/** Reads a skill by its name, never by a path. A link to a file somewhere else is not a skill. */
export function readSkill(name: string, version: string, names: readonly string[], folder = SKILLS): { skill: Skill; hash: string } {
  if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(name)) throw new Refused('skill', 'A skill is named in small letters, such as careful-reader. It is not a path.');
  const path = join(folder, `${name}.md`);
  let text = '';
  try {
    const found = lstatSync(path);
    if (found.isFile() && found.nlink === 1 && found.size <= 160_000 && realpathSync(path) === path) text = readFileSync(path, 'utf8');
  } catch { /* Refused below. */ }
  if (!text.trim() || text.length > 40_000) throw new Refused('skill', `There is no usable skill ${name}. It must be a file of its own, ${name}.md, in tools/benchmark/skills.`);
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const problem = privateText(line.replaceAll('\t', ' '), names);
    if (problem) throw new Refused('skill', `Line ${index + 1} of the skill ${name} ${problem}.`);
  }
  return { skill: { name, version, text }, hash: createHash('sha256').update(text).digest('hex') };
}
