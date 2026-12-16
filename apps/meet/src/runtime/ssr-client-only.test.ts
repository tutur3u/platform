import { expect, it } from 'vitest';
import {
  stubClientOnlyLoaders,
  stubClientOnlyModulesOnServer,
} from './ssr-client-only';

const source = `// Phòng họp 🎥
import dynamic from 'next/dynamic';
import { lazy } from 'react';

const Sheets = dynamic(
  () => import('./meet-sheets-stage').then((m) => m.MeetSheetsStage),
  { ssr: false, loading: StageSkeleton }
);
const Shell = dynamic(() => import('./call-shell'), {
  loading: () => <CallPreparation />,
});
const Editor = lazy(() => import('@tuturuuu/programming-ui'));
export const after = 'tầng';
`;

it('drops the import of ssr:false loaders and keeps every position', () => {
  const output = stubClientOnlyLoaders(source, 'stage.tsx');
  expect(output).not.toBeNull();
  expect(output).not.toContain('meet-sheets-stage');
  expect(output).toMatch(/dynamic\(\n {2}__ssrNever +,\n/u);
  expect(output).toContain('function __ssrNever(){return new Promise(()=>{})}');
  expect(output).toContain('{ ssr: false, loading: StageSkeleton }');
  // Server-rendered components and plain React.lazy keep their loaders.
  expect(output).toContain("import('./call-shell')");
  expect(output).toContain("import('@tuturuuu/programming-ui')");
  // The stub declaration follows the last line, so no position moves.
  const original = output?.slice(0, source.length) ?? '';
  expect(original.split('\n').length).toBe(source.split('\n').length);
  expect(original.indexOf("'tầng'")).toBe(source.indexOf("'tầng'"));
});

it('keeps every line break of a loader that starts on its own line', () => {
  const code = `import dynamic from 'next/dynamic';
const Forms = dynamic(
  () =>
    import('./forms/meet-forms-activity').then(
      (module) => module.MeetFormsActivity
    ),
  { ssr: false }
);
const Short = dynamic(() =>
  import('a'), { ssr: false });
export const marker = 1;
`;
  const output = stubClientOnlyLoaders(code, 'call-activities.tsx') ?? '';
  expect(output).not.toContain('meet-forms-activity');
  expect(output).not.toContain("import('a')");
  const lines = (text: string) =>
    [...text.matchAll(/\n/gu)].map((match) => match.index);
  expect(lines(output.slice(0, code.length))).toEqual(lines(code));
  expect(output.indexOf('export const marker')).toBe(
    code.indexOf('export const marker')
  );
});

it('stubs a client-only dynamic nested in another call options', () => {
  const output = stubClientOnlyLoaders(
    `import dynamic from 'next/dynamic';
dynamic(() => import('outer'), {
  ssr: true,
  loading: dynamic(() => import('inner'), { ssr: false }),
});`,
    'a.tsx'
  );
  expect(output).toContain("import('outer')");
  expect(output).not.toContain("import('inner')");

  const both = stubClientOnlyLoaders(
    `import dynamic from 'next/dynamic';
dynamic(() => import('outer'), {
  ssr: false,
  loading: dynamic(() => import('inner'), { ssr: false }),
});`,
    'b.tsx'
  );
  expect(both).not.toContain("import('outer')");
  expect(both).not.toContain("import('inner')");
});

it('follows a renamed default import', () => {
  const output = stubClientOnlyLoaders(
    `import load from 'next/dynamic';
const A = load(() => import('monaco-editor'), { 'ssr': false });`,
    'a.ts'
  );
  expect(output).not.toContain('monaco-editor');
});

it('leaves other dynamic calls alone', () => {
  for (const code of [
    // ssr left on, computed or non-literal
    `import dynamic from 'next/dynamic';
dynamic(() => import('a'), { ssr: true });`,
    `import dynamic from 'next/dynamic';
const off = false;
dynamic(() => import('a'), { ssr: off });`,
    // ssr overridden later or by a spread
    `import dynamic from 'next/dynamic';
dynamic(() => import('a'), { ssr: false, ssr: true });`,
    `import dynamic from 'next/dynamic';
dynamic(() => import('a'), { ssr: false, ...options });`,
    // the import shadowed by a local binding
    `import dynamic from 'next/dynamic';
function render(dynamic) {
  return dynamic(() => import('a'), { ssr: false });
}`,
    `import dynamic from 'next/dynamic';
const { dynamic: load } = helpers;
function wrap({ dynamic }) {
  return dynamic(() => import('a'), { ssr: false });
}`,
    // a different function called dynamic
    `import dynamic from 'next/dynamic';
import other from './other';
other(() => import('a'), { ssr: false });`,
    `import dynamic from './dynamic';
dynamic(() => import('a'), { ssr: false });`,
    `const dynamic = (f) => f;
dynamic(() => import('a'), { ssr: false });`,
  ])
    expect(stubClientOnlyLoaders(code, 'a.ts')).toBeNull();
});

it('runs in the server build only', () => {
  const plugin = stubClientOnlyModulesOnServer();
  const applies = plugin.applyToEnvironment as (env: {
    name: string;
  }) => boolean;
  expect(plugin.apply).toBe('build');
  expect(applies({ name: 'ssr' })).toBe(true);
  expect(applies({ name: 'client' })).toBe(false);
});
