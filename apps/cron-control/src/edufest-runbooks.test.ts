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
});
