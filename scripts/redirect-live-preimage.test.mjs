// The legacy redirect Worker's committed and rendered configuration must keep
// every serving redirect. apps/gateway/redirect-live-preimage.json pins the
// vars and service bindings read from the live tuturuuu-apex-redirect
// version. A release that drops an allowlisted app, a binding or the Tasks
// status would silently drop that app's live redirect, so any difference fails
// here until the pin is refreshed from a fresh provider read.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  parseJsonc,
  REDIRECT_CONFIG,
  readRedirectConfig,
} from './active-app-mounts.mjs';

const PIN_PATH = fileURLToPath(
  new URL('../apps/gateway/redirect-live-preimage.json', import.meta.url)
);
const pin = JSON.parse(readFileSync(PIN_PATH, 'utf8'));

function appList(value) {
  return String(value ?? '')
    .split(',')
    .map((app) => app.trim())
    .filter(Boolean);
}

function bindingKey({ binding, service }) {
  return `${binding}=${service}`;
}

/** A binding as compared: every key, in a stable order. */
function exactBinding(entry) {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(entry ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))
    )
  );
}

/** Differences that would drop or change a serving redirect, or add one unreviewed. */
function livePreimageProblems(config, live, { additions } = {}) {
  const problems = [];
  const vars = config?.vars ?? {};
  const services = Array.isArray(config?.services) ? config.services : [];
  for (const [name, value] of Object.entries(live.vars))
    if (name !== 'SUBDOMAIN_REDIRECT_APPS' && vars[name] !== value)
      problems.push(`${name} is ${JSON.stringify(vars[name])}, live ${value}`);
  const apps = appList(vars.SUBDOMAIN_REDIRECT_APPS);
  const liveApps = appList(live.vars.SUBDOMAIN_REDIRECT_APPS);
  for (const app of liveApps)
    if (!apps.includes(app))
      problems.push(`SUBDOMAIN_REDIRECT_APPS drops live app ${app}`);
  for (const entry of live.services) {
    const matches = services.filter(({ binding }) => binding === entry.binding);
    if (
      matches.length !== 1 ||
      exactBinding(matches[0]) !== exactBinding(entry)
    )
      problems.push(
        `${entry.binding} must bind exactly ${entry.service}, found ${JSON.stringify(matches)}`
      );
  }
  if (!additions) return problems;
  for (const app of apps)
    if (!liveApps.includes(app) && !additions.apps.includes(app))
      problems.push(`SUBDOMAIN_REDIRECT_APPS adds unreviewed app ${app}`);
  for (const [name, value] of Object.entries(vars))
    if (!Object.hasOwn(live.vars, name) && additions.vars[name] !== value)
      problems.push(`unreviewed var ${name}=${JSON.stringify(value)}`);
  const known = new Set(
    [...live.services, ...additions.services].map(exactBinding)
  );
  for (const entry of services)
    if (!known.has(exactBinding(entry)))
      problems.push(`unreviewed binding ${bindingKey(entry)}`);
  return problems;
}

test('the pin is a complete serving redirect: every live app has its binding', () => {
  assert.equal(pin.worker, 'tuturuuu-apex-redirect');
  assert.match(pin.version.id, /^[0-9a-f]{8}-[0-9a-f-]{27}$/u);
  const bindings = new Set(pin.services.map(({ binding }) => binding));
  for (const app of appList(pin.vars.SUBDOMAIN_REDIRECT_APPS))
    assert.ok(bindings.has(`APP_${app.toUpperCase()}`), `${app} is unbound`);
  assert.equal(pin.vars.TASKS_LEGACY_REDIRECT_STATUS, '301');
});

test('the committed redirect config equals the live vars and bindings', () => {
  const committed = parseJsonc(readFileSync(REDIRECT_CONFIG, 'utf8'));
  assert.deepEqual(committed.vars, pin.vars);
  assert.deepEqual(
    committed.services.map(exactBinding).sort(),
    pin.services.map(exactBinding).sort()
  );
});

test('the rendered release keeps every live redirect and adds only reviewed hosts', () => {
  assert.deepEqual(
    livePreimageProblems(readRedirectConfig(false), pin, {
      additions: pin.reviewedAdditions,
    }),
    []
  );
});

test('the activated render still keeps every live redirect', () => {
  assert.deepEqual(livePreimageProblems(readRedirectConfig(true), pin), []);
});

test('any dropped app, binding or status fails the comparison', () => {
  const rendered = readRedirectConfig(false);
  const options = { additions: pin.reviewedAdditions };
  for (const app of appList(pin.vars.SUBDOMAIN_REDIRECT_APPS)) {
    const vars = {
      ...rendered.vars,
      SUBDOMAIN_REDIRECT_APPS: appList(rendered.vars.SUBDOMAIN_REDIRECT_APPS)
        .filter((entry) => entry !== app)
        .join(','),
    };
    assert.match(
      livePreimageProblems({ ...rendered, vars }, pin, options).join('\n'),
      new RegExp(`drops live app ${app}$`, 'mu')
    );
  }
  for (const entry of pin.services) {
    const services = rendered.services.filter(
      ({ binding }) => binding !== entry.binding
    );
    assert.match(
      livePreimageProblems({ ...rendered, services }, pin, options).join('\n'),
      new RegExp(`^${entry.binding} must bind`, 'mu')
    );
    const swapped = rendered.services.map((binding) =>
      binding.binding === entry.binding
        ? { ...binding, service: 'tuturuuu-other' }
        : binding
    );
    assert.notDeepEqual(
      livePreimageProblems({ ...rendered, services: swapped }, pin, options),
      []
    );
    const widened = rendered.services.map((binding) =>
      binding.binding === entry.binding
        ? { ...binding, entrypoint: 'Other' }
        : binding
    );
    assert.match(
      livePreimageProblems(
        { ...rendered, services: widened },
        pin,
        options
      ).join('\n'),
      new RegExp(`^${entry.binding} must bind`, 'mu')
    );
  }
  for (const name of Object.keys(pin.vars)) {
    const vars = { ...rendered.vars };
    delete vars[name];
    assert.notDeepEqual(
      livePreimageProblems({ ...rendered, vars }, pin, options),
      []
    );
  }
  const tasks307 = {
    ...rendered,
    vars: { ...rendered.vars, TASKS_LEGACY_REDIRECT_STATUS: '307' },
  };
  assert.match(
    livePreimageProblems(tasks307, pin, options).join('\n'),
    /TASKS_LEGACY_REDIRECT_STATUS is "307", live 301/u
  );
});

test('an unreviewed addition fails the comparison', () => {
  const rendered = readRedirectConfig(false);
  const options = { additions: pin.reviewedAdditions };
  const added = {
    ...rendered,
    vars: {
      ...rendered.vars,
      SUBDOMAIN_REDIRECT_APPS: `${rendered.vars.SUBDOMAIN_REDIRECT_APPS},ghost`,
      GHOST_LEGACY_REDIRECT_STATUS: '301',
    },
    services: [
      ...rendered.services,
      { binding: 'APP_GHOST', service: 'tuturuuu-ghost' },
    ],
  };
  assert.deepEqual(livePreimageProblems(added, pin, options), [
    'SUBDOMAIN_REDIRECT_APPS adds unreviewed app ghost',
    'unreviewed var GHOST_LEGACY_REDIRECT_STATUS="301"',
    'unreviewed binding APP_GHOST=tuturuuu-ghost',
  ]);
});
