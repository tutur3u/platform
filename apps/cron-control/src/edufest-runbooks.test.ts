import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runbookPath, SCENARIO_IDS } from '@tuturuuu/edufest-ops';

// Every scenario the sentinel can raise must point Mira at a complete runbook.
const root = fileURLToPath(new URL('../../../', import.meta.url));
const SECTIONS = [
  '## Symptoms',
  '## Check',
  '## Fix',
  '## Verify',
  '## Rollback',
];

describe('runbooks', () => {
  it.each(SCENARIO_IDS)(
    '%s has a runbook with every section in order',
    (id) => {
      const path = `${root}${runbookPath(id)}`;
      expect(existsSync(path)).toBe(true);
      const text = readFileSync(path, 'utf8');
      expect(text).toContain(`Scenario \`${id}\`.`);
      const positions = SECTIONS.map((section) => text.indexOf(section));
      expect(positions.every((p) => p > 0)).toBe(true);
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    }
  );

  it('the skill lists every runbook', () => {
    const skill = readFileSync(
      `${root}plugins/tuturuuu/skills/tuturuuu-edufest-oncall/SKILL.md`,
      'utf8'
    );
    for (const id of SCENARIO_IDS) expect(skill).toContain(`runbooks/${id}.md`);
  });
  it('requires explicit owner confirmation for every manual rollback, voting resume and rollback breaker re-arm', () => {
    const path = `${root}plugins/tuturuuu/skills/tuturuuu-edufest-oncall/`;
    const commands = readFileSync(`${path}references/commands.md`, 'utf8');
    const voting = readFileSync(`${path}runbooks/vote-tally-stuck.md`, 'utf8');
    const skill = readFileSync(`${path}SKILL.md`, 'utf8');
    expect(commands).toMatch(
      /Explicit owner confirmation for every manual rollback/u
    );
    expect(commands).toMatch(
      /Explicit owner confirmation for `worker.rollback`/u
    );
    expect(voting).toMatch(
      /explicit owner confirmation before resuming voting/u
    );
    expect(skill).toMatch(/manual rollback and every voting resume/u);
    expect(commands + skill).not.toMatch(
      /unless the sentinel already|sentinel did not already run/u
    );
  });
});
