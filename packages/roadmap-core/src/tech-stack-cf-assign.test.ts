import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { collectTechStack } from './collect-tech-stack.ts';

test('classifies a cf assign only for the Worker it names, never a sibling, a dry run or a comment', () => {
  const start = {
    dependencies: { '@tanstack/react-start': '*' },
    devDependencies: { 'vite-plus': '*', void: '*' },
    scripts: { build: 'vp build' },
  };
  const classify = (assignLine: string) => {
    const root = mkdtempSync(join(tmpdir(), 'roadmap-cf-assign-'));
    const write = (name: string, body: unknown) => {
      mkdirSync(join(root, name, '..'), { recursive: true });
      writeFileSync(
        join(root, name),
        typeof body === 'string' ? body : JSON.stringify(body)
      );
    };
    try {
      write('apps/meet/package.json', start);
      write(
        'apps/meet/void.config.ts',
        "export default { target: 'cloudflare' };"
      );
      write('apps/meet-realtime/package.json', { scripts: {} });
      write('apps/meet-realtime/cloudflare.config.ts', 'export default {};');
      write(
        '.github/workflows/meet-cloudflare.yaml',
        ['        run: |', assignLine].join('\n')
      );
      const apps = collectTechStack(root);
      return (id: string) =>
        apps.find((app) => app.id === id)?.current.deployCli;
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
  const assign =
    '          node ../../scripts/ci/void-cf-publisher.mjs assign --worker tuturuuu-meet --version "$version" --expect-current "$serving"';

  const live = classify(assign);
  expect(live('meet')).toBe('cf');
  expect(live('meet-realtime')).toBeNull();

  const sibling = classify(
    assign.replace('tuturuuu-meet ', 'tuturuuu-meet-realtime ')
  );
  expect(sibling('meet')).toBeNull();
  expect(sibling('meet-realtime')).toBe('cf');

  for (const inert of [
    assign.replace('assign', 'assign --dry-run'),
    `          # ${assign.trim()}`,
  ]) {
    const deployCli = classify(inert);
    expect(deployCli('meet')).toBeNull();
    expect(deployCli('meet-realtime')).toBeNull();
  }
});
