import { mountIndex, normalize, workspaceOwner } from './canonical-paths.mjs';
import { parse } from '@babel/parser';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as registry from '../../packages/utils/src/app-mounts.ts';
import {
  committedMountBases,
  readCommittedConfig,
  resolveActiveMounts,
} from '../active-app-mounts.mjs';
import { webFallbacks } from '../web-route-fallbacks.ts';

const active = new Set(
  resolveActiveMounts(committedMountBases(readCommittedConfig()), registry)
);
const root = new URL('../../apps/web/src/app/', import.meta.url);
const dashboard = '[locale]/(dashboard)/[wsId]/';

function owner(file) {
  const parts = normalize(file)
    .split('/')
    .filter((part) => part && !part.startsWith('(') && !part.startsWith('@'));
  const index = parts.indexOf('[wsid]');
  if (
    index < 0 ||
    parts[0] === 'api' ||
    !/^(page|layout|default)\.[jt]sx?$/.test(parts.at(-1))
  )
    return;
  return workspaceOwner(parts.slice(index + 1, -1));
}

function validateDeadline(value, now = Date.now) {
  assert.match(value, /^\d{4}-\d{2}-\d{2}$/);
  const date = new Date(value);
  assert.ok(Number.isFinite(date.getTime()), 'Invalid removal date');
  assert.equal(date.toISOString().slice(0, 10), value);
  const days = (date.getTime() - now()) / 86400000;
  assert.ok(
    days > 0 && days <= 120,
    'Fallback removal must be within 120 days'
  );
}

function violations(files, mounts, records, read = readFileSync) {
  const allowed = new Map(
    records.map(({ route, app }) => [dashboard + route, app])
  );
  return files.filter((file) => {
    const app = owner(file);
    if (!app || !mounts.has(app) || allowed.get(file) === app) return false;
    if (
      file === dashboard + 'calendar/page.tsx' ||
      file === dashboard + 'tasks/[[...slug]]/page.tsx'
    ) {
      const source = read(new URL(file, root), 'utf8');
      const ast = parse(source, {
        sourceType: 'module',
        plugins: ['typescript', 'jsx'],
      });
      const page = ast.program.body.find(
        (node) => node.type === 'ExportDefaultDeclaration'
      )?.declaration;
      const last = page?.body?.body?.at(-1)?.expression;
      return (
        last?.type !== 'CallExpression' ||
        last.callee.name !== 'redirect' ||
        JSON.stringify(page.body).includes('"type":"ReturnStatement"') ||
        /"type":"JSX|createElement/.test(JSON.stringify(ast))
      );
    }
    return true;
  });
}

test('mounted workspace pages have one UI owner', () => {
  const files = readdirSync(root, { recursive: true });
  assert.deepEqual(violations(files, active, webFallbacks), []);
  assert.equal(
    new Set(webFallbacks.map((record) => record.route)).size,
    webFallbacks.length
  );
  for (const record of webFallbacks) {
    const file = dashboard + record.route;
    assert.ok(files.includes(file), file);
    assert.equal(owner(file), record.app);
    assert.ok(active.has(record.app));
    validateDeadline(record.removeAfter);
  }
});

test('a grouped duplicate fails while inactive apps and APIs stay available', () => {
  const duplicate = dashboard + '(new)/documents/extra/page.tsx';
  const files = [
    duplicate,
    dashboard + 'wiki/page.tsx',
    'api/v1/workspaces/[wsId]/wiki/route.ts',
  ];
  assert.deepEqual(violations(files, new Set(['docs-app']), webFallbacks), [
    duplicate,
  ]);
  assert.deepEqual(violations(files, new Set(['wiki']), webFallbacks), [
    files[1],
  ]);
});

test('fallback removal window follows the injected clock', () => {
  const day = 86400000;
  const today = Math.floor(Date.now() / day) * day;
  const clock = () => today;
  const date = (days) =>
    new Date(today + days * day).toISOString().slice(0, 10);
  const expiry = {
    name: 'AssertionError',
    message: 'Fallback removal must be within 120 days',
  };
  for (const bad of [undefined, 'bad', date(0).slice(0, 4) + '-02-30']) {
    assert.throws(() => validateDeadline(bad, clock), {
      name: 'AssertionError',
    });
  }
  validateDeadline(date(120), clock);
  for (const days of [-1, 0, 121]) {
    assert.throws(() => validateDeadline(date(days), clock), expiry);
  }
  assert.throws(() => validateDeadline(date(120), () => today - day), expiry);
});

for (const [path, app] of [
  ['Finance/page.tsx', 'finance'],
  ['boards/page.tsx', 'tasks'],
  ['%66inance/page.tsx', 'finance'],
  ['lms/learn/page.tsx', 'learn'],
  ['lms/teach/page.tsx', 'teach'],
  ['finance/default.tsx', 'finance'],
  ['//finance/page.tsx', 'finance'],
  ['%2566inance/page.tsx', 'finance'],
  ['Ｆinance/page.tsx', 'finance'],
  ['lms%2flearn/page.tsx', 'learn'],
]) {
  test('detect duplicate route ' + path, () => {
    const duplicate = dashboard + path;
    assert.deepEqual(violations([duplicate], new Set([app]), []), [duplicate]);
  });
}

test('normalize registry and filesystem separators', () => {
  assert.equal(mountIndex({ tasks: '/tasks/' }).get('tasks'), 'tasks');
  assert.equal(
    owner((dashboard + 'finance/page.tsx').replaceAll('/', '\\')),
    'finance'
  );
});

test('reject early non-JSX returns before a redirect', () => {
  const file = dashboard + 'calendar/page.tsx';
  const source =
    "export default function Page() { if (wsId) return 'other'; redirect('/calendar'); }";
  assert.deepEqual(
    violations([file], new Set(['calendar']), [], () => source),
    [file]
  );
});

test('live removal window expires as UTC advances', (t) => {
  const day = 86400000;
  const start = Math.floor(Date.now() / day) * day;
  const due = new Date(start + 60 * day).toISOString().slice(0, 10);
  let now = start;
  t.mock.method(Date, 'now', () => now);
  validateDeadline(due);
  now += 61 * day;
  assert.throws(
    () => validateDeadline(due),
    {
      name: 'AssertionError',
      message: 'Fallback removal must be within 120 days',
    },
    'expired fallback was accepted'
  );
});
