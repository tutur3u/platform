import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as registry from '../../packages/utils/src/app-mounts.ts';
import { active, check } from './canonical-links.mjs';

const root = new URL('../../', import.meta.url);
const deadline = 'apps/web/src/app/api/cron/tasks/deadline-reminders/route.ts';
const devbox = 'packages/sdk/src/cli/devbox-setup-service.ts';

test('outbound links use the canonical workspace builder', () => {
  const files = [deadline, devbox];
  for (const dir of [
    'packages/transactional/emails',
    'apps/web/src/lib/notifications',
    'packages/sdk/src',
    'packages/ui/src/lib',
  ]) {
    for (const file of readdirSync(new URL(dir + '/', root), {
      recursive: true,
    })) {
      if (/\.[jt]sx?$/.test(file) && !/\.test\./.test(file))
        files.push(dir + '/' + file);
    }
  }
  for (const file of readdirSync(new URL('apps/web/src/', root), {
    recursive: true,
  })) {
    if (
      /(?:navigation|sidebar|app-url|link-builder)[^/]*\.tsx?$/.test(file) &&
      !/\.test\./.test(file)
    )
      files.push('apps/web/src/' + file);
  }
  const issues = [];
  for (const file of new Set(files)) {
    const source = readFileSync(new URL(file, root), 'utf8');
    if (file === deadline || file === devbox)
      assert.match(source, /\bworkspaceAppUrl\s*\(/, file);
    for (const line of check(source, file)) issues.push(file + ':' + line);
  }
  assert.deepEqual(issues, []);
});

test('workspace-first mail links and legacy dashboard hosts fail', () => {
  assert.deepEqual(
    check('const taskUrl = `${base}/${ws}/boards/${board}?task=${id}`;'),
    [1]
  );
  assert.deepEqual(
    check('const link = <a href={"/" + ws + "/documents"} />;'),
    [1]
  );
  assert.deepEqual(
    check(
      'function dashboard(){ return "https://infrastructure.tuturuuu.com/root/devboxes"; }'
    ),
    [1]
  );
  assert.deepEqual(check('const link = <a href="/wiki/s#example" />;'), []);
  assert.deepEqual(
    check(
      'function mailOriginFor(){return "https://mail.tuturuuu.com"}\nconst link=<a href="https://mail.tuturuuu.com/acme"/>;',
      'packages/sdk/src/cli/mail-admin.ts'
    ),
    [2]
  );
  assert.deepEqual(
    check(
      'function mailOriginFor(){return "https://mail.tuturuuu.com/acme"}',
      'packages/sdk/src/cli/mail-admin.ts'
    ),
    [1]
  );
  assert.deepEqual(check('const href = { href: "/api/v1/tasks" };'), []);
});

test('canonical helper retains the registered base and encoded destination', () => {
  for (const app of active) {
    const url = registry.workspaceAppUrl({
      app,
      activeMounts: active,
      workspace: 'team',
      locale: 'vi',
      segments: ['a/b'],
    });
    assert.equal(
      url,
      'https://tuturuuu.com' + registry.getAppBasePath(app) + '/team/a%2Fb'
    );
  }
});

for (const source of [
  'export const taskUrl = "/team/boards/123";',
  'export const taskUrl = "/team/%62oards/123";',
  'export const docsHref = "https://tuturuuu.com/team/%64ocuments/doc-1";',
  'export const taskUrl = "https://tuturuuu.com/team/boards%2F123";',
  'export const taskUrl = "/%65n/team/boards/123";',
  'export const dashboardUrl = "//infrastructure.tuturuuu.com/root/devboxes";',
  'export const tasksUrl = "//tasks.tuturuuu.com/team/boards/1";',
  'export const taskUrl = "//tuturuuu.com/team/boards/1";',
  'export const tasksUrl = "http://tasks.tuturuuu.com/team/boards/1";',
  'export const devboxUrl = "https://infrastructure.tuturuuu.com\\\\root\\\\devboxes";',
  'export const taskUrl = "https://tuturuuu.com/team\\\\boards\\\\1";',
  'export const taskUrl = "/team/boards\\\\1";',
  'export const tasksUrl = "/\\\\tasks.tuturuuu.com/team";',
  'export const devboxUrl = "https://Infrastructure.tuturuuu.com/root/devboxes";',
  'export const taskUrl = "https://TUTURUUU.com/team/boards/1";',
  'export const taskUrl = "/EN/team/boards/1";',
  'export const taskUrl = "/team/Boards/1";',
  'export const slideUrl = "/team/office/Slides/new";',
  'export const taskUrl = "https://tuturuuu.com/" + "/team/boards/1";',
  'export const taskUrl = "https://tuturuuu.com/tasks/";',
  'export const taskUrl = "https://tuturuuu.com/en/tasks/team/boards/1";',
  'export const taskUrl = "https://tuturuuu.com/tasks//team/boards/1";',
  'export const docsUrl = "https://docs.tuturuuu.com/team/doc-1";',
  'export const adminUrl = "https://admin.tuturuuu.com/root/devboxes";',
  'export const adminUrl = "/team/admin/devboxes";',
  'export const docsUrl = "/team/docs/doc-1";',
  'export const getDashboard = () => "https://infrastructure.tuturuuu.com/root/devboxes";',
  'export const url = "/team/boards/1";',
  'export const obj = { href: process.env.X ? "/team/boards/1" : "/" };',
  'export const obj = { "task_url": "/team/boards/1" };',
  'export const tasksUrl = "https://tasks.tuturuuu.com?task=1";',
]) {
  test('reject legacy link in ' + source, () => {
    assert.deepEqual(check(source), [1]);
  });
}

test('canonical links and external paths stay allowed', () => {
  for (const url of [
    '/tasks/team/boards/1',
    '/api/v1/tasks',
    'https://example.org/team/boards',
    '/wiki/s#example',
  ]) {
    assert.deepEqual(check('const url = ' + JSON.stringify(url)), []);
  }
});

test('public documentation and transport exceptions are exact', () => {
  const config = 'apps/web/src/app/[locale]/shared/navigation-config.tsx';
  assert.deepEqual(
    check('const link = {href:"https://docs.tuturuuu.com"}', config),
    []
  );
  assert.deepEqual(
    check('const link = {href:"https://docs.tuturuuu.com/team/doc"}', config),
    [1]
  );
  const sdk = 'packages/sdk/src/platform.ts';
  assert.deepEqual(
    check('const DEFAULT_TASKS_BASE_URL = "https://tasks.tuturuuu.com"', sdk),
    []
  );
  assert.deepEqual(
    check(
      'const DEFAULT_TASKS_BASE_URL = "https://tasks.tuturuuu.com/team"',
      sdk
    ),
    [1]
  );
});

for (const value of [
  '\t/team/boards/1',
  '\n/team/boards/1',
  '\r/team/boards/1',
  ' /team/boards/1',
  '\u0001/team/boards/1',
  'ht\ttps://tasks.tuturuuu.com/team/boards/1',
  'h\nttps://tasks.tuturuuu.com/team/boards/1',
  ' https://tasks.tuturuuu.com/team/boards/1',
  'https://tasks.tuturuuu.com./team/boards/1',
  'https://tuturuuu.com./team/boards/1',
  'https://tasks.tuturuuu.com\u3002/team/boards/1',
  'https://tasks.tuturuuu.com\uff0e/team/boards/1',
  '/team/%2562oards/123',
  '/team/boards%252f123',
  '/%2565n/team/boards/123',
  '/team%231/boards/1',
  '/team%3f1/boards/1',
  '/team\uff0fboards\uff0f1',
  '/team%ef%bc%8fboards%ef%bc%8f1',
  'https://www.tuturuuu.com/team/boards/1',
  'https://tuturuuu.com/tasks/en/team/boards/1',
]) {
  test('browser URL spelling ' + JSON.stringify(value), () => {
    assert.deepEqual(check('const taskUrl = ' + JSON.stringify(value)), [1]);
  });
}

for (const expression of [
  '`${baseUrl}/` + "/team/boards/1"',
  '`${baseUrl}//team/boards/1`',
  '`https://tasks.tuturuuu.com${path}`',
  '"https://tasks.tuturuuu.com" + path',
  '`https://tuturuuu.com${locale}/${ws}/boards/${id}`',
  '`/${ws}/boards${query}`',
  '`${origin}${localePrefix}/${ws}/boards/${id}`',
  '`/team/${"boards"}/1`',
  '`https://${"tasks"}.tuturuuu.com/team/boards/1`',
  '"/team/boards/1" as string',
  '"/team/boards/1" satisfies string',
  '("/team/boards/1")!',
  '("/team" + "/boards/1") as const',
  'new URL("/team/boards/1","https://tuturuuu.com")',
  '"/team".concat("/boards/1")',
]) {
  test('literal destination in ' + expression, () => {
    assert.deepEqual(check('const taskUrl = ' + expression), [1]);
  });
}

test('direct SDK transport re-export as a navigation URL', () => {
  assert.deepEqual(
    check('export { DEFAULT_TASKS_BASE_URL as taskUrl } from "./cli/config"'),
    [1]
  );
});

test('transport and documentation exceptions reject near matches', () => {
  const config = 'apps/web/src/app/[locale]/shared/navigation-config.tsx';
  const sdk = 'packages/sdk/src/cli/config.ts';
  for (const [file, source] of [
    [config, 'const link = {href:"https://docs.tuturuuu.com/"}'],
    [config, 'const link = {href:"/team/documents/doc"}'],
    [sdk, 'const link = {href:"https://docs.tuturuuu.com"}'],
    [sdk, 'const DEFAULT_CALENDAR_BASE_URL = "https://calendar.tuturuuu.com"'],
    [sdk, 'const DEFAULT_TASKS_BASE_URL = "https://tasks.tuturuuu.com/"'],
    [config, 'const DEFAULT_TASKS_BASE_URL = "https://tasks.tuturuuu.com"'],
  ])
    assert.deepEqual(check(source, file), [1], source);
});

for (const path of [
  '/tasks/..%2fteam/boards/1',
  '/api/..%2fteam/boards/1',
  '/team/x/..%2fboards/1',
  '/tasks/%252e%252e/team/boards/1',
  '/api/%252e%252e/team/boards/1',
  '/api/\uff0e\uff0e/team/boards/1',
  '/api/%ef%bc%8e%ef%bc%8e/team/boards/1',
  '/team/%252e/boards/1',
  '/team/\uff0e/boards/1',
  '/team/.%2fboards/1',
  '/tasks/..%2f..%2fteam/boards/1',
]) {
  test('decoded traversal ' + path, () => {
    assert.deepEqual(check('const taskUrl = ' + JSON.stringify(path)), [1]);
  });
}

for (const expression of [
  '`https://tuturuuu.com${wsPath}/boards/1`',
  '`https://tuturuuu.com${wsPath}/finance/1`',
  '`${protocol}//tasks.tuturuuu.com/team/boards/1`',
  '`${protocol}//tuturuuu.com/team/boards/1`',
  '`${scheme}://tasks.tuturuuu.com/team/boards/1`',
  '`https://tasks.tuturuuu.com${sep}team/boards/1`',
  '`/${ws}/boards${sep}1`',
  'new URL("/team/boards/1", "https://tuturuuu.com").href',
  'new URL("/team/boards/1", "https://tuturuuu.com").toString()',
  'new globalThis.URL("/team/boards/1", "https://tuturuuu.com")',
  'new window.URL("/team/boards/1", "https://tuturuuu.com").href',
  '`${new URL("/team/boards/1", "https://tuturuuu.com").href}`',
]) {
  test('expression boundaries ' + expression, () => {
    assert.deepEqual(check('const taskUrl = ' + expression), [1]);
  });
}

test('URL href in a JSX attribute', () => {
  assert.deepEqual(
    check(
      'const link = <a href={new URL("/team/boards/1", "https://tuturuuu.com").href} />;'
    ),
    [1]
  );
});

for (const path of [
  '/team%ef%bc%8fboards%ef%bc%8f1%zz',
  '/team/100%',
  '/team/%ff',
  '/team/%252525252562oards/1',
]) {
  test('collect encoding finding ' + path, () => {
    const file = 'notification.ts';
    const source =
      'const href = "/";\nconst taskUrl = ' +
      JSON.stringify(path) +
      ';\nconst url="/team/boards/1";';
    assert.deepEqual(
      check(source, file).map((line) => file + ':' + line),
      ['notification.ts:2', 'notification.ts:3']
    );
  });
}

for (const source of [
  'function script(){return `${header("pre-push")}${chainLookup(context)}\\nruntime=${quote(runtime)}\\ntmp=$(mktemp /tmp/example.XXXXXX)\\nprintf "%s"`}',
  'function percent(){return `${(value * 100).toFixed(1)}%`}',
  'const summary = probe => `${formatBytes(probe.freeBytes)} free (${probe.freePercent.toFixed(1)}%) on the volume holding ${cwd}`',
  'found.push(`${probe.freePercent.toFixed(1)}% free < ${thresholds.minFreePercent * factor}%`)',
  'found.push(`${probe.inodeFreePercent.toFixed(1)}% inodes free < ${thresholds.minFreeInodePercent * factor}%`)',
  'reasons.push(`${probe.freePercent.toFixed(1)}% free < ${thresholds.minFreePercent}%`)',
  'reasons.push(`${probe.inodeFreePercent.toFixed(1)}% inodes free < ${thresholds.minFreeInodePercent}%`)',
  'volumes.map(volume => `${volume.pressure.toUpperCase().padEnd(8)} ${volume.path}: ${formatBytes(volume.freeBytes)} free of ${formatBytes(volume.totalBytes)} (${volume.freePercent.toFixed(1)}%)`)',
  'const health = h => `${((num(get(h,"errorRate")) ?? 0)*100).toFixed(2)}% (${get(h,"errors")} in 15 min)`',
]) {
  test('non-link template ' + source, () => {
    assert.deepEqual(check(source), []);
  });
}

test('opaque origin still exposes workspace-first links', () => {
  assert.deepEqual(check('const href = `${getOrigin()}/team/boards/1`'), [1]);
});

for (const expression of [
  '`${origin}${localePrefix}/team/boards/1`',
  '`${`${origin}${localePrefix}`}/team/boards/1`',
  'origin + localePrefix + "/team/boards/1"',
  '`${origin}${localePrefix}/en/tasks/team/boards/1`',
  '`${origin}${localePrefix}/tasks/`',
  '`${origin}${localePrefix}/tasks//team/boards/1`',
  '`${a}${b}//tasks.tuturuuu.com/team/boards/1`',
  '`${a}${b}://tasks.tuturuuu.com/team/boards/1`',
  '`${origin}\\\\team\\\\boards\\\\1`',
  '`${protocol}\\\\\\\\tasks.tuturuuu.com/team/boards/1`',
  '`${scheme}:/\\\\tasks.tuturuuu.com/team/boards/1`',
  '` ${origin}/team/boards/1`',
  '`\\t${origin}/team/boards/1`',
  '`\\r${origin}/team/boards/1`',
  '`\\n${origin}/team/boards/1`',
  '` ${protocol}//tasks.tuturuuu.com/team/boards/1`',
  '`${wsPrefix}boards/1`',
  'wsPrefix + "boards/1"',
  '`${wsPrefix}documents/doc-1`',
  '`${`${wsPrefix}`}boards/1`',
  '`${wsPath}%2fboards/1`',
  '`${wsPath}／boards/1`',
  '"/tasks//..%2fteam/boards/1"',
]) {
  test('dynamic path detection ' + expression, () => {
    assert.deepEqual(check('const href = ' + expression), [1]);
  });
}

for (const expression of [
  '` ${(value*100).toFixed(1)}%`',
  '`${used}/${total} (${pct}%)`',
  '"https://tuturuuu.com/tasks/team/100%25"',
  '"/api/v1/items/100%25"',
  '"/wiki/100%25-coverage"',
]) {
  test('allow percent data ' + expression, () => {
    assert.deepEqual(check('const href = ' + expression), []);
  });
}
